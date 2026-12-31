import { config } from "../config";
import { createServiceClient } from "./supabase";
import { razorpay } from "./razorpay";
import { expireCouponReservations, runScheduledAutomationsIfDue } from "./coupons";
import { stripAdminProductFields } from "./serializers";

export type ReservationOutcome = {
  outcome:
    | "confirmed"
    | "late_confirmed"
    | "already_confirmed"
    | "refund_required"
    | "duplicate_payment_conflict"
    | "released"
    | "already_finalized"
    | "restored"
    | "already_restored"
    | "skipped_non_restockable"
    | "not_found";
  reason?: string;
  released?: number;
  restored?: number;
  confirmed_items?: number;
  status?: string;
};

export function isMissingReservationRpcError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /could not find the function|does not exist|schema cache/i.test(error.message || "")
  );
}

/**
 * Derive total / reserved / available stock for customer-facing responses.
 * Exposes `stock_quantity` as `available_stock` so all existing UI stock checks
 * reflect real purchasable stock without hiding products held in other carts.
 */
export function enrichProductStock<T extends Record<string, unknown>>(product: T): T {
  const sanitized = stripAdminProductFields(product);
  const totalStock = Math.max(0, Number(sanitized.stock_quantity ?? 0));
  const reservedStock = Math.max(0, Number(sanitized.reserved_stock ?? 0));
  const availableStock = Math.max(0, totalStock - reservedStock);
  return {
    ...sanitized,
    total_stock: totalStock,
    reserved_stock: reservedStock,
    available_stock: availableStock,
    stock_quantity: availableStock,
  };
}

export function enrichCartItemsStock<T extends { product?: Record<string, unknown> | null }>(
  items: T[]
): T[] {
  return items.map((item) =>
    item.product ? { ...item, product: enrichProductStock(item.product) } : item
  );
}

/**
 * Release overdue ACTIVE Razorpay reservations safely across multiple workers.
 * Uses PostgreSQL `FOR UPDATE SKIP LOCKED` inside the RPC.
 */
export async function expireOverdueReservations(limit = 100): Promise<number> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("expire_inventory_reservations", {
    p_limit: limit,
  });

  if (!error) {
    return typeof data === "number" ? data : 0;
  }

  if (isMissingReservationRpcError(error)) {
    // Fallback to previous migration's RPC if new migration hasn't been applied yet
    const fallback = await service.rpc("expire_pending_razorpay_orders", {
      p_limit: limit,
    });
    if (!fallback.error) {
      return typeof fallback.data === "number" ? fallback.data : 0;
    }
    return 0;
  }

  throw error;
}

/**
 * Atomically release ACTIVE reservations for an order (payment failed, cancelled, or expired).
 */
export async function releaseOrderReservation(params: {
  orderId: string;
  targetStatus: "RELEASED" | "EXPIRED";
  reason: string;
  actorId?: string | null;
  paymentStatus?: "failed" | "pending" | "refunded" | null;
  orderStatus?: "cancelled" | null;
}): Promise<ReservationOutcome> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("release_order_reservation", {
    p_order_id: params.orderId,
    p_target_status: params.targetStatus,
    p_reason: params.reason,
    p_actor_id: params.actorId ?? null,
    p_payment_status: params.paymentStatus ?? null,
    p_order_status: params.orderStatus ?? "cancelled",
  });

  if (!error && data) {
    return data as ReservationOutcome;
  }

  if (isMissingReservationRpcError(error)) {
    // Graceful pre-migration fallback: update order status only if still pending
    const patch: Record<string, string> = {};
    if (params.orderStatus) patch.status = params.orderStatus;
    if (params.paymentStatus) patch.payment_status = params.paymentStatus;
    if (Object.keys(patch).length > 0) {
      await service
        .from("orders")
        .update(patch)
        .eq("id", params.orderId)
        .eq("payment_status", "pending");
    }
    return { outcome: "released", released: 0, status: params.targetStatus };
  }

  throw error;
}

/**
 * Atomically confirm order reservation after payment is verified via Razorpay API/webhook.
 * Handles late payments arriving after expiration by re-acquiring stock or flagging refund.
 */
export async function confirmOrderReservation(params: {
  orderId: string;
  paymentId: string;
  expectedRazorpayOrderId: string;
  amountPaise?: number;
}): Promise<ReservationOutcome & { refundInitiated?: boolean }> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("confirm_order_reservation", {
    p_order_id: params.orderId,
    p_payment_id: params.paymentId,
  });

  if (error) {
    if (isMissingReservationRpcError(error)) {
      // Pre-migration fallback using optimistic conditional update
      const { data: updated, error: updateError } = await service
        .from("orders")
        .update({
          payment_status: "paid",
          payment_id: params.paymentId,
          status: "confirmed",
        })
        .eq("id", params.orderId)
        .eq("payment_provider", "razorpay")
        .eq("payment_id", params.expectedRazorpayOrderId)
        .eq("payment_status", "pending")
        .select("id")
        .maybeSingle();
      if (updateError) throw updateError;
      if (updated) return { outcome: "confirmed" };
      const { data: latest } = await service
        .from("orders")
        .select("payment_status, payment_id")
        .eq("id", params.orderId)
        .maybeSingle();
      if (latest?.payment_status === "paid" && latest.payment_id === params.paymentId) {
        return { outcome: "already_confirmed" };
      }
      return { outcome: "refund_required", reason: "Order reservation expired before payment confirmation" };
    }
    throw error;
  }

  const outcome = (data || { outcome: "not_found" }) as ReservationOutcome;

  // If payment was captured after reservation expired and stock is gone -> initiate refund workflow
  if (outcome.outcome === "refund_required") {
    let refundInitiated = false;
    try {
      await razorpay.payments.refund(params.paymentId, {
        ...(params.amountPaise ? { amount: params.amountPaise } : {}),
        notes: {
          order_id: params.orderId,
          reason: outcome.reason || "stock_unavailable_after_reservation_expiry",
        },
      });
      refundInitiated = true;
      await service
        .from("orders")
        .update({
          reconciliation_status: "REFUND_INITIATED",
          payment_status: "refunded",
          updated_at: new Date().toISOString(),
        })
        .eq("id", params.orderId);
    } catch (refundErr) {
      console.error("[inventory] Automatic refund initiation failed; manual refund required", {
        orderId: params.orderId,
        paymentId: params.paymentId,
        error: refundErr instanceof Error ? refundErr.message : String(refundErr),
      });
    }
    return { ...outcome, refundInitiated };
  }

  return outcome;
}

/**
 * Restore inventory once when a confirmed order is cancelled or returned with restockable condition.
 */
export async function restoreOrderInventory(params: {
  orderId: string;
  reason: string;
  actorId?: string | null;
  restock?: boolean;
}): Promise<ReservationOutcome> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("restore_confirmed_order_inventory", {
    p_order_id: params.orderId,
    p_reason: params.reason,
    p_actor_id: params.actorId ?? null,
    p_restock: params.restock ?? true,
  });

  if (error) {
    if (isMissingReservationRpcError(error)) {
      return { outcome: "already_finalized", restored: 0 };
    }
    throw error;
  }
  return (data || { outcome: "not_found" }) as ReservationOutcome;
}

let workerTimer: ReturnType<typeof setInterval> | null = null;
let workerRunning = false;

export function startReservationExpiryWorker() {
  if (workerTimer) return;

  const runSweep = async () => {
    if (workerRunning) return;
    workerRunning = true;
    try {
      const expired = await expireOverdueReservations(100);
      if (expired > 0) {
        console.log(`[inventory-worker] Expired ${expired} overdue reservation(s)`);
      }
      const expiredCoupons = await expireCouponReservations(100);
      if (expiredCoupons > 0) {
        console.log(`[coupon-worker] Expired ${expiredCoupons} overdue coupon reservation(s)`);
      }
      void runScheduledAutomationsIfDue();
    } catch (err) {
      console.error(
        "[inventory-worker] Expiration sweep failed:",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      workerRunning = false;
    }
  };

  // Run once immediately on boot (recovers any reservations that expired while server restarted)
  void runSweep();
  workerTimer = setInterval(runSweep, config.reservationSweepIntervalMs);
  if (typeof workerTimer.unref === "function") {
    workerTimer.unref();
  }
}

export function stopReservationExpiryWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
