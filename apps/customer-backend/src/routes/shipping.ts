import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { createUserClient } from "../lib/supabase";

const router = Router();

function getBridgeConfig() {
  const adminUrl = (process.env.ADMIN_BACKEND_INTERNAL_URL || process.env.ADMIN_BACKEND_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const secret = (process.env.INTERNAL_SERVICE_SECRET || "").trim();
  return { adminUrl, secret, configured: Boolean(adminUrl && secret) };
}

export async function fetchInternalShipping<T>(
  path: string,
  timeoutMs = 7000
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const { adminUrl, secret, configured } = getBridgeConfig();
  if (!configured) {
    return { ok: false, status: 503, error: "Courier serviceability is not enabled yet." };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${adminUrl}/api/internal/shipping${path}`, {
      headers: {
        "x-internal-service-key": secret,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: typeof (data as { error?: string }).error === "string"
          ? (data as { error: string }).error
          : `Shipping check failed (${res.status})`,
      };
    }
    return { ok: true, data: data as T };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : "Shipping service unreachable",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Customer-facing PIN code serviceability check (proxied through admin-backend's single Delhivery client).
 * NEVER exposes Delhivery tokens or internal warehouse credentials.
 */
router.get("/serviceability", async (req, res) => {
  const pincode = String(req.query.pincode || "").trim();
  if (!/^[0-9]{6}$/.test(pincode)) {
    return res.status(400).json({ error: "Enter a valid 6-digit Indian PIN code." });
  }

  const result = await fetchInternalShipping<{
    pincode: string;
    serviceable: boolean;
    prepaid: boolean;
    cod: boolean;
    embargoed: boolean;
    city: string | null;
    reason: string | null;
    source: string;
  }>(`/serviceability?pincode=${encodeURIComponent(pincode)}`);

  if (!result.ok) {
    // Degrade gracefully when courier integration is not configured yet
    return res.json({
      pincode,
      serviceable: true,
      prepaid: true,
      cod: true,
      embargoed: false,
      city: null,
      reason: null,
      source: "fallback",
    });
  }
  return res.json(result.data);
});

/** Customer-facing expected delivery TAT (never fabricates delivery dates) */
router.get("/tat", async (req, res) => {
  const dest = String(req.query.destinationPincode || "").trim();
  const mode = req.query.mode === "Express" ? "Express" : "Surface";
  if (!/^[0-9]{6}$/.test(dest)) {
    return res.status(400).json({ error: "Enter a valid 6-digit Indian PIN code." });
  }

  const result = await fetchInternalShipping<{
    available: boolean;
    estimatedDays: number | null;
    expectedDeliveryDate: string | null;
    shippingMode?: string;
  }>(`/tat?destinationPincode=${encodeURIComponent(dest)}&mode=${mode}`);

  if (!result.ok) {
    return res.json({ available: false, estimatedDays: null, expectedDeliveryDate: null });
  }
  return res.json(result.data);
});

/** Customer-safe order tracking timeline (authenticated, order-owner scoped) */
router.get("/track/:orderId", requireAuth, async (req, res) => {
  const result = await fetchInternalShipping<Record<string, unknown>>(
    `/track/${encodeURIComponent(req.params.orderId)}?userId=${encodeURIComponent(req.user!.id)}`
  );

  if (result.ok) {
    return res.json(result.data);
  }

  // Fallback directly to order status when shipping bridge is offline/unconfigured
  const supabase = createUserClient(req.accessToken!);
  const { data: order } = await supabase
    .from("orders")
    .select("id, order_number, status")
    .eq("id", req.params.orderId)
    .eq("user_id", req.user!.id)
    .maybeSingle();

  if (!order) return res.status(404).json({ error: "Order not found" });
  return res.json({
    orderNumber: order.order_number,
    orderStatus: order.status,
    hasShipment: false,
    timeline: [],
  });
});

export default router;
