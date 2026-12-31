import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import {
  DelhiveryError,
  calculateChargeableWeightGrams,
  calculateDelhiveryShippingCost,
  canTransitionShipmentStatus,
  cancelDelhiveryShipment,
  checkNdrUplStatus,
  checkPincodeServiceability,
  createDelhiveryPickupRequest,
  createDelhiveryWarehouse,
  fetchDelhiveryDocument,
  fetchWaybills,
  generateDelhiveryLabel,
  getDelhiveryConfig,
  getDelhiveryPublicStatus,
  getEligibleNdrActions,
  getExpectedTat,
  manifestDelhiveryShipment,
  processDocumentWebhookEvent,
  processScanWebhookEvent,
  rupeesToPaise,
  submitDelhiveryNdrAction,
  trackDelhiveryShipments,
  updateDelhiveryEwaybill,
  updateDelhiveryShipment,
  updateDelhiveryWarehouse,
  type NormalizedShipmentStatus,
} from "../lib/delhivery";

const router = Router();

function isMissingShippingSchemaError(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    err.code === "42703" ||
    /does not exist|schema cache|could not find/i.test(err.message || "")
  );
}

function handleErr(res: import("express").Response, err: unknown) {
  if (err instanceof z.ZodError) {
    return res.status(400).json({ error: err.flatten() });
  }
  if (err instanceof DelhiveryError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  const msg = err instanceof Error ? err.message : "Shipping operation failed";
  return res.status(500).json({ error: msg });
}

async function writeAudit(
  supabase: ReturnType<typeof createServiceClient>,
  params: {
    entityType: string;
    entityId?: string | null;
    action: string;
    previousValues?: unknown;
    newValues?: unknown;
    reason?: string;
    actorId?: string | null;
  }
) {
  await supabase
    .from("shipping_audit_logs")
    .insert({
      entity_type: params.entityType,
      entity_id: params.entityId || null,
      action: params.action,
      previous_values: params.previousValues ?? null,
      new_values: params.newValues ?? null,
      reason: params.reason || null,
      actor_id: params.actorId || null,
    })
    .then(() => undefined, () => undefined);
}

async function getDefaultWarehouse(supabase: ReturnType<typeof createServiceClient>) {
  const { data } = await supabase
    .from("shipping_warehouses")
    .select("*")
    .eq("provider_code", "delhivery")
    .eq("is_active", true)
    .order("is_default", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

// ============================================
// STATUS, SETTINGS & OVERVIEW
// ============================================

router.get("/status", requireAdmin, async (_req, res) => {
  const supabase = createServiceClient();
  const providerStatus = getDelhiveryPublicStatus();
  const { data: settings, error } = await supabase
    .from("shipping_providers")
    .select("*")
    .eq("code", "delhivery")
    .maybeSingle();

  if (error && isMissingShippingSchemaError(error)) {
    return res.json({
      schemaMissing: true,
      provider: providerStatus,
      settings: null,
    });
  }
  return res.json({
    schemaMissing: false,
    provider: providerStatus,
    settings,
  });
});

router.patch("/settings", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        is_enabled: z.boolean().optional(),
        auto_pickup_enabled: z.boolean().optional(),
        scan_webhook_active: z.boolean().optional(),
        document_webhook_active: z.boolean().optional(),
        rvp_qc_enabled: z.boolean().optional(),
        default_shipping_mode: z.enum(["Surface", "Express"]).optional(),
        default_package_weight_grams: z.number().int().min(10).max(50000).optional(),
        default_length_cm: z.number().positive().max(300).optional(),
        default_breadth_cm: z.number().positive().max(300).optional(),
        default_height_cm: z.number().positive().max(300).optional(),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const { data: prev } = await supabase
      .from("shipping_providers")
      .select("*")
      .eq("code", "delhivery")
      .maybeSingle();

    const { data, error } = await supabase
      .from("shipping_providers")
      .update({ ...body, updated_by: req.user!.id })
      .eq("code", "delhivery")
      .select("*")
      .single();

    if (error) return res.status(500).json({ error: error.message });
    await writeAudit(supabase, {
      entityType: "shipping_providers",
      entityId: data.id,
      action: "settings_updated",
      previousValues: prev,
      newValues: data,
      actorId: req.user!.id,
    });
    res.json(data);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get("/overview", requireAdmin, async (_req, res) => {
  try {
    const supabase = createServiceClient();
    const [shipRes, pendingOrdersRes, ndrRes, retRes, codRes] = await Promise.all([
      supabase.from("shipping_shipments").select("id, status, payment_mode, rto_inspection_status"),
      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .in("status", ["confirmed", "processing", "pending"])
        .neq("payment_status", "failed"),
      supabase.from("shipping_ndr_records").select("id", { count: "exact", head: true }).is("resolved_at", null),
      supabase.from("shipping_returns").select("id", { count: "exact", head: true }).not("status", "in", "(closed,rejected)"),
      supabase.from("cod_collections").select("financial_state, expected_amount_paise, net_settled_paise, discrepancy_paise"),
    ]);

    if (shipRes.error && isMissingShippingSchemaError(shipRes.error)) {
      return res.json({
        schemaMissing: true,
        provider: getDelhiveryPublicStatus(),
        counts: {},
      });
    }

    const shipments = shipRes.data || [];
    const byStatus: Record<string, number> = {};
    for (const s of shipments) {
      byStatus[s.status] = (byStatus[s.status] || 0) + 1;
    }

    const codRows = codRes.data || [];
    const codExpectedPaise = codRows.reduce((s, r) => s + Number(r.expected_amount_paise || 0), 0);
    const codDiscrepancyCount = codRows.filter((r) => r.financial_state === "DISCREPANCY").length;
    const codBankVerifiedPaise = codRows
      .filter((r) => r.financial_state === "BANK_CREDIT_VERIFIED")
      .reduce((s, r) => s + Number(r.net_settled_paise ?? r.expected_amount_paise ?? 0), 0);

    return res.json({
      schemaMissing: false,
      provider: getDelhiveryPublicStatus(),
      counts: {
        pendingOrders: pendingOrdersRes.count || 0,
        totalShipments: shipments.length,
        readyForPickup: (byStatus.MANIFESTED || 0) + (byStatus.PICKUP_PENDING || 0) + (byStatus.NOT_PICKED || 0),
        inTransit: (byStatus.PICKED_UP || 0) + (byStatus.IN_TRANSIT || 0) + (byStatus.AT_DESTINATION_HUB || 0),
        outForDelivery: byStatus.OUT_FOR_DELIVERY || 0,
        delivered: byStatus.DELIVERED || 0,
        rto: (byStatus.RTO_INITIATED || 0) + (byStatus.RTO_IN_TRANSIT || 0) + (byStatus.RTO_DELIVERED || 0),
        pendingReconciliation: byStatus.PENDING_RECONCILIATION || 0,
        openNdr: ndrRes.count || 0,
        openReturns: retRes.count || 0,
        codExpectedPaise,
        codBankVerifiedPaise,
        codDiscrepancyCount,
      },
      byStatus,
    });
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// PENDING ORDERS (REQUIRES EXPLICIT ADMIN APPROVAL BEFORE MANIFEST)
// ============================================

router.get("/pending-orders", requireAdmin, async (_req, res) => {
  try {
    const supabase = createServiceClient();
    const { data: orders, error } = await supabase
      .from("orders")
      .select("*, items:order_items(id, product_name_snapshot, quantity, unit_price, total_price)")
      .in("status", ["pending", "confirmed", "processing"])
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) return res.status(500).json({ error: error.message });

    const { data: shipments } = await supabase
      .from("shipping_shipments")
      .select("order_id, id, awb, status, shipment_direction")
      .eq("shipment_direction", "forward")
      .neq("status", "CANCELLED");

    const activeByOrder = new Map<string, { id: string; awb: string | null; status: string }>();
    for (const s of shipments || []) {
      activeByOrder.set(s.order_id, s);
    }

    const pending = (orders || []).filter((o) => {
      // Only show eligible orders without an active forward shipment
      if (activeByOrder.has(o.id)) return false;
      // Never manifest unpaid Razorpay orders
      if (o.payment_provider === "razorpay" && o.payment_status !== "paid") return false;
      return true;
    });

    res.json({ data: pending });
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// SERVICEABILITY, TAT, RATE QUOTE & WAYBILLS
// ============================================

router.get("/serviceability", requireAdmin, async (req, res) => {
  try {
    const pincode = String(req.query.pincode || "").trim();
    const bypassCache = req.query.fresh === "true";
    const result = await checkPincodeServiceability(createServiceClient(), pincode, { bypassCache });
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get("/tat", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const dest = String(req.query.destinationPincode || "").trim();
    let origin = String(req.query.originPincode || "").trim();
    const mode = req.query.mode === "Express" ? "Express" : "Surface";

    if (!origin) {
      const wh = await getDefaultWarehouse(supabase);
      origin = wh?.pincode || "";
    }
    const result = await getExpectedTat(supabase, {
      originPincode: origin,
      destinationPincode: dest,
      shippingMode: mode,
    });
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/quote", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        originPincode: z.string().regex(/^[0-9]{6}$/).optional(),
        destinationPincode: z.string().regex(/^[0-9]{6}$/),
        shippingMode: z.enum(["Surface", "Express"]).default("Surface"),
        paymentMode: z.enum(["Prepaid", "COD", "Pickup", "REPL"]).default("Prepaid"),
        actualWeightGrams: z.number().int().positive().max(50000),
        lengthCm: z.number().positive().max(300),
        breadthCm: z.number().positive().max(300),
        heightCm: z.number().positive().max(300),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    let origin = body.originPincode || "";
    if (!origin) {
      const wh = await getDefaultWarehouse(supabase);
      origin = wh?.pincode || "";
    }
    if (!origin) {
      return res.status(400).json({ error: "Configure a default pickup warehouse or provide originPincode." });
    }

    const result = await calculateDelhiveryShippingCost({
      ...body,
      originPincode: origin,
    });
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/waybills/fetch", requireAdmin, async (req, res) => {
  try {
    const body = z.object({ count: z.number().int().min(1).max(100).default(5) }).parse(req.body);
    const awbs = await fetchWaybills(body.count);
    const supabase = createServiceClient();
    const env = getDelhiveryConfig().env;

    const rows = awbs.map((awb) => ({
      provider_code: "delhivery",
      awb,
      status: "available",
      environment: env,
    }));
    if (rows.length > 0) {
      await supabase.from("shipping_waybills").upsert(rows, { onConflict: "awb" });
    }
    res.status(201).json({ count: awbs.length, awbs });
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// WAREHOUSES
// ============================================

router.get("/warehouses", requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await createServiceClient()
      .from("shipping_warehouses")
      .select("*")
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) {
      if (isMissingShippingSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    handleErr(res, err);
  }
});

const warehouseSchema = z.object({
  warehouse_name: z.string().trim().min(2).max(120),
  contact_person: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(10).max(20),
  email: z.string().email().optional().nullable(),
  address_line_1: z.string().trim().min(5).max(250),
  address_line_2: z.string().trim().max(250).optional().nullable(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^[0-9]{6}$/),
  country: z.string().default("India"),
  return_address: z.string().max(250).optional().nullable(),
  return_city: z.string().max(80).optional().nullable(),
  return_state: z.string().max(80).optional().nullable(),
  return_pincode: z.string().regex(/^[0-9]{6}$/).optional().nullable(),
  is_default: z.boolean().default(false),
  is_active: z.boolean().default(true),
  syncWithDelhivery: z.boolean().default(false),
});

router.post("/warehouses", requireAdmin, async (req, res) => {
  try {
    const body = warehouseSchema.parse(req.body);
    const { syncWithDelhivery, ...rowData } = body;
    const supabase = createServiceClient();

    if (rowData.is_default) {
      await supabase
        .from("shipping_warehouses")
        .update({ is_default: false })
        .eq("provider_code", "delhivery");
    }

    let synced = false;
    let providerResponse: unknown = null;
    if (syncWithDelhivery) {
      const fullAddr = [rowData.address_line_1, rowData.address_line_2].filter(Boolean).join(", ");
      const r = await createDelhiveryWarehouse({
        name: rowData.warehouse_name,
        email: rowData.email || undefined,
        phone: rowData.phone,
        address: fullAddr,
        city: rowData.city,
        country: rowData.country,
        pin: rowData.pincode,
        return_address: rowData.return_address || fullAddr,
        return_city: rowData.return_city || rowData.city,
        return_state: rowData.return_state || rowData.state,
        return_pin: rowData.return_pincode || rowData.pincode,
      });
      synced = true;
      providerResponse = r.response;
    }

    const { data, error } = await supabase
      .from("shipping_warehouses")
      .insert({
        ...rowData,
        provider_code: "delhivery",
        synced_with_provider: synced,
        last_synced_at: synced ? new Date().toISOString() : null,
        provider_response: providerResponse,
        created_by: req.user!.id,
      })
      .select("*")
      .single();

    if (error) return res.status(400).json({ error: error.message });
    await writeAudit(supabase, {
      entityType: "shipping_warehouses",
      entityId: data.id,
      action: "warehouse_created",
      newValues: data,
      actorId: req.user!.id,
    });
    res.status(201).json(data);
  } catch (err) {
    handleErr(res, err);
  }
});

router.patch("/warehouses/:id", requireAdmin, async (req, res) => {
  try {
    const body = warehouseSchema.partial().parse(req.body);
    const { syncWithDelhivery, ...patchData } = body;
    const supabase = createServiceClient();

    const { data: existing } = await supabase
      .from("shipping_warehouses")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!existing) return res.status(404).json({ error: "Warehouse not found" });

    if (patchData.is_default) {
      await supabase
        .from("shipping_warehouses")
        .update({ is_default: false })
        .eq("provider_code", "delhivery")
        .neq("id", req.params.id);
    }

    let providerResponse: unknown = existing.provider_response;
    let synced = Boolean(existing.synced_with_provider);
    if (syncWithDelhivery) {
      const merged = { ...existing, ...patchData };
      const fullAddr = [merged.address_line_1, merged.address_line_2].filter(Boolean).join(", ");
      const r = await updateDelhiveryWarehouse({
        name: merged.warehouse_name,
        address: fullAddr,
        pin: merged.pincode,
        phone: merged.phone,
      });
      synced = true;
      providerResponse = r.response;
    }

    const { data, error } = await supabase
      .from("shipping_warehouses")
      .update({
        ...patchData,
        synced_with_provider: synced,
        ...(syncWithDelhivery ? { last_synced_at: new Date().toISOString() } : {}),
        provider_response: providerResponse,
      })
      .eq("id", req.params.id)
      .select("*")
      .single();

    if (error) return res.status(400).json({ error: error.message });
    await writeAudit(supabase, {
      entityType: "shipping_warehouses",
      entityId: data.id,
      action: "warehouse_updated",
      previousValues: existing,
      newValues: data,
      actorId: req.user!.id,
    });
    res.json(data);
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// SHIPMENTS — EXPLICIT ADMIN APPROVAL REQUIRED
// ============================================

router.get("/shipments", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const status = req.query.status ? String(req.query.status) : "";
    const awb = req.query.awb ? String(req.query.awb).trim() : "";

    let query = supabase
      .from("shipping_shipments")
      .select("*, order:orders(order_number, status, payment_status, payment_provider, total, user_id), events:shipping_shipment_events(*)")
      .order("created_at", { ascending: false })
      .limit(100);

    if (status) query = query.eq("status", status);
    if (awb) query = query.ilike("awb", `%${awb}%`);

    const { data, error } = await query;
    if (error) {
      if (isMissingShippingSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    handleErr(res, err);
  }
});

router.get("/shipments/:id", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("shipping_shipments")
      .select(
        "*, order:orders(*, items:order_items(*)), events:shipping_shipment_events(*), documents:shipping_documents(*), packages:shipping_packages(*), ndr:shipping_ndr_records(*)"
      )
      .eq("id", req.params.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Shipment not found" });

    const { data: cod } = await supabase
      .from("cod_collections")
      .select("*")
      .eq("shipment_id", req.params.id)
      .maybeSingle();

    res.json({ ...data, cod_collection: cod || null });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/shipments", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        orderId: z.string().uuid(),
        warehouseId: z.string().uuid().optional(),
        shippingMode: z.enum(["Surface", "Express"]).default("Surface"),
        /** Actual packed parcel weight in grams — NEVER inferred from products.net_quantity */
        actualWeightGrams: z.number().int().min(10).max(50000),
        lengthCm: z.number().positive().max(300),
        breadthCm: z.number().positive().max(300),
        heightCm: z.number().positive().max(300),
        hsnCode: z.string().max(20).optional(),
        ewaybillNumber: z.string().max(40).optional(),
        productDescription: z.string().max(200).optional(),
        idempotencyKey: z.string().min(8).max(120).optional(),
      })
      .parse(req.body);

    const supabase = createServiceClient();

    // Idempotency guard: prevent duplicate clicks from manifesting twice
    if (body.idempotencyKey) {
      const { data: dup } = await supabase
        .from("shipping_shipments")
        .select("*")
        .eq("idempotency_key", body.idempotencyKey)
        .maybeSingle();
      if (dup) return res.json({ duplicate: true, shipment: dup });
    }

    const { data: order, error: orderErr } = await supabase
      .from("orders")
      .select("*, items:order_items(product_name_snapshot, quantity)")
      .eq("id", body.orderId)
      .maybeSingle();

    if (orderErr) return res.status(500).json({ error: orderErr.message });
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.status === "cancelled" || order.status === "returned") {
      return res.status(409).json({ error: `Cannot ship a ${order.status} order.` });
    }
    if (order.payment_provider === "razorpay" && order.payment_status !== "paid") {
      return res.status(409).json({
        error: "Cannot create a Prepaid shipment for an unpaid Razorpay order.",
      });
    }

    // Prevent duplicate active forward shipment for the same order
    const { data: existingShip } = await supabase
      .from("shipping_shipments")
      .select("id, awb, status")
      .eq("order_id", order.id)
      .eq("shipment_direction", "forward")
      .neq("status", "CANCELLED")
      .maybeSingle();
    if (existingShip) {
      return res.status(409).json({
        error: `This order already has an active shipment (${existingShip.awb || existingShip.status}).`,
        shipment: existingShip,
      });
    }

    const warehouse = body.warehouseId
      ? (await supabase.from("shipping_warehouses").select("*").eq("id", body.warehouseId).maybeSingle()).data
      : await getDefaultWarehouse(supabase);

    if (!warehouse) {
      return res.status(400).json({
        error: "Configure an active pickup warehouse (exact Delhivery warehouse name) before creating shipments.",
      });
    }

    const addr = (order.shipping_address || {}) as Record<string, string>;
    const destPin = String(addr.pincode || "").trim();
    if (!/^[0-9]{6}$/.test(destPin)) {
      return res.status(400).json({ error: "Order shipping address is missing a valid 6-digit PIN code." });
    }

    const isCod = order.payment_provider === "cod";
    const paymentMode = isCod ? "COD" : "Prepaid";

    // Re-check serviceability before manifest
    const svc = await checkPincodeServiceability(supabase, destPin);
    if (!svc.serviceable) {
      return res.status(409).json({ error: svc.reason || "Destination PIN code is not serviceable." });
    }
    if (isCod && !svc.cod) {
      return res.status(409).json({ error: "COD is not serviceable for this destination PIN code." });
    }

    const totalRupees = Number(order.total || 0);
    const totalPaise = rupeesToPaise(totalRupees);
    const codPaise = isCod ? totalPaise : 0;
    const customerShippingPaise = rupeesToPaise(order.shipping_fee || 0);
    const items = (order.items || []) as Array<{ product_name_snapshot: string; quantity: number }>;
    const totalQty = items.reduce((s, i) => s + (Number(i.quantity) || 1), 0) || 1;
    const description =
      body.productDescription?.trim() ||
      items.map((i) => i.product_name_snapshot).join(", ").slice(0, 180) ||
      "Gold Covering Jewellery";

    const { chargeableWeightGrams } = calculateChargeableWeightGrams({
      actualWeightGrams: body.actualWeightGrams,
      lengthCm: body.lengthCm,
      breadthCm: body.breadthCm,
      heightCm: body.heightCm,
    });

    const cfg = getDelhiveryConfig();
    const clientOrderRef = order.order_number;

    // Best-effort shipping cost estimate (never blocks manifest if rate quote fails)
    let estimatedCourierCostPaise: number | null = null;
    try {
      const q = await calculateDelhiveryShippingCost({
        originPincode: warehouse.pincode,
        destinationPincode: destPin,
        shippingMode: body.shippingMode,
        paymentMode,
        actualWeightGrams: body.actualWeightGrams,
        lengthCm: body.lengthCm,
        breadthCm: body.breadthCm,
        heightCm: body.heightCm,
      });
      estimatedCourierCostPaise = q.estimatedCostPaise;
    } catch {
      estimatedCourierCostPaise = null;
    }

    // Reserve DB row FIRST in CREATED state for crash/timeout reconciliation
    const { data: created, error: createErr } = await supabase
      .from("shipping_shipments")
      .insert({
        order_id: order.id,
        provider_code: "delhivery",
        environment: cfg.env,
        warehouse_id: warehouse.id,
        pickup_location_name: warehouse.warehouse_name,
        client_order_ref: clientOrderRef,
        idempotency_key: body.idempotencyKey || `manifest:${order.id}:${Date.now()}`,
        shipment_direction: "forward",
        payment_mode: paymentMode,
        shipping_mode: body.shippingMode,
        status: "CREATED",
        actual_weight_grams: body.actualWeightGrams,
        length_cm: body.lengthCm,
        breadth_cm: body.breadthCm,
        height_cm: body.heightCm,
        chargeable_weight_grams: chargeableWeightGrams,
        package_count: 1,
        declared_value_paise: totalPaise,
        cod_amount_paise: codPaise,
        customer_shipping_paise: customerShippingPaise,
        estimated_courier_cost_paise: estimatedCourierCostPaise,
        hsn_code: body.hsnCode || null,
        ewaybill_number: body.ewaybillNumber || null,
        product_description: description,
        seller_invoice_number: order.order_number,
        shipping_address_snapshot: addr,
        approved_by: req.user!.id,
        approved_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (createErr) return res.status(400).json({ error: createErr.message });

    try {
      const addressLine = [addr.address_line_1 || addr.address_line1, addr.address_line_2 || addr.address_line2]
        .filter(Boolean)
        .join(", ");

      const manifest = await manifestDelhiveryShipment({
        pickupLocationName: warehouse.warehouse_name,
        orderNumber: order.order_number,
        clientOrderRef,
        customerName: addr.full_name || "Customer",
        addressLine,
        city: addr.city || "",
        state: addr.state || "",
        pincode: destPin,
        phone: addr.phone || "",
        paymentMode,
        shippingMode: body.shippingMode,
        totalAmountRupees: totalRupees,
        codAmountRupees: isCod ? totalRupees : 0,
        productDescription: description,
        quantity: totalQty,
        actualWeightGrams: body.actualWeightGrams,
        lengthCm: body.lengthCm,
        breadthCm: body.breadthCm,
        heightCm: body.heightCm,
        sellerInvoiceNumber: order.order_number,
        hsnCode: body.hsnCode,
        ewaybillNumber: body.ewaybillNumber,
        returnName: warehouse.warehouse_name,
        returnAddress: warehouse.return_address || warehouse.address_line_1,
        returnCity: warehouse.return_city || warehouse.city,
        returnState: warehouse.return_state || warehouse.state,
        returnPincode: warehouse.return_pincode || warehouse.pincode,
      });

      const trackingUrl = `https://www.delhivery.com/track/package/${encodeURIComponent(manifest.awb)}`;

      const { data: updated } = await supabase
        .from("shipping_shipments")
        .update({
          awb: manifest.awb,
          status: "MANIFESTED",
          tracking_url: trackingUrl,
          manifest_request_payload: manifest.request,
          manifest_response_payload: manifest.response,
          manifested_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", created.id)
        .select("*")
        .single();

      await supabase.from("shipping_packages").insert({
        shipment_id: created.id,
        awb: manifest.awb,
        is_master: true,
        box_number: 1,
        weight_grams: body.actualWeightGrams,
        length_cm: body.lengthCm,
        breadth_cm: body.breadthCm,
        height_cm: body.heightCm,
        description,
      });

      // Initialize independent COD financial record when payment_mode = COD
      if (isCod) {
        await supabase.from("cod_collections").insert({
          order_id: order.id,
          shipment_id: created.id,
          awb: manifest.awb,
          financial_state: "COD_EXPECTED",
          expected_amount_paise: codPaise,
        });
      }

      await supabase.from("shipping_shipment_events").insert({
        shipment_id: created.id,
        awb: manifest.awb,
        event_key: `manifest:${manifest.awb}`,
        normalized_status: "MANIFESTED",
        provider_status: "Manifested",
        location: warehouse.city,
        instructions: "Approved and manifested by admin",
        source: "manifest",
        occurred_at: new Date().toISOString(),
        raw_payload: manifest.response,
      });

      await supabase
        .from("orders")
        .update({ status: "processing" })
        .eq("id", order.id)
        .in("status", ["pending", "confirmed"]);

      await writeAudit(supabase, {
        entityType: "shipping_shipments",
        entityId: created.id,
        action: "shipment_manifested",
        newValues: { awb: manifest.awb, order_id: order.id, payment_mode: paymentMode },
        actorId: req.user!.id,
      });

      return res.status(201).json(updated);
    } catch (manifestErr) {
      const isTimeout = manifestErr instanceof DelhiveryError && manifestErr.code === "DELHIVERY_TIMEOUT";
      const safeMsg = manifestErr instanceof Error ? manifestErr.message : "Manifest failed";
      await supabase
        .from("shipping_shipments")
        .update({
          status: isTimeout ? "PENDING_RECONCILIATION" : "EXCEPTION",
          last_error: safeMsg,
          manifest_response_payload:
            manifestErr instanceof DelhiveryError ? (manifestErr.details as object) || null : null,
        })
        .eq("id", created.id);
      throw manifestErr;
    }
  } catch (err) {
    handleErr(res, err);
  }
});

router.patch("/shipments/:id", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        name: z.string().max(120).optional(),
        phone: z.string().max(20).optional(),
        add: z.string().max(250).optional(),
        weightGrams: z.number().int().positive().max(50000).optional(),
        lengthCm: z.number().positive().max(300).optional(),
        breadthCm: z.number().positive().max(300).optional(),
        heightCm: z.number().positive().max(300).optional(),
        reason: z.string().min(2).max(200),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ship) return res.status(404).json({ error: "Shipment not found" });
    if (!ship.awb) return res.status(409).json({ error: "Shipment has no AWB yet." });

    const r = await updateDelhiveryShipment({
      awb: ship.awb,
      name: body.name,
      phone: body.phone,
      add: body.add,
      weightGrams: body.weightGrams,
      lengthCm: body.lengthCm,
      breadthCm: body.breadthCm,
      heightCm: body.heightCm,
    });

    const patch: Record<string, unknown> = {};
    if (body.weightGrams) patch.actual_weight_grams = body.weightGrams;
    if (body.lengthCm) patch.length_cm = body.lengthCm;
    if (body.breadthCm) patch.breadth_cm = body.breadthCm;
    if (body.heightCm) patch.height_cm = body.heightCm;

    const { data: updated } =
      Object.keys(patch).length > 0
        ? await supabase.from("shipping_shipments").update(patch).eq("id", ship.id).select("*").single()
        : { data: ship };

    await writeAudit(supabase, {
      entityType: "shipping_shipments",
      entityId: ship.id,
      action: "shipment_updated",
      previousValues: ship,
      newValues: { request: r.request, response: r.response },
      reason: body.reason,
      actorId: req.user!.id,
    });

    res.json({ shipment: updated, providerResponse: r.response });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/shipments/:id/cancel", requireAdmin, async (req, res) => {
  try {
    const reason = String(req.body?.reason || "Admin cancelled shipment").slice(0, 200);
    const supabase = createServiceClient();
    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();

    if (!ship) return res.status(404).json({ error: "Shipment not found" });
    if (ship.status === "CANCELLED") {
      return res.status(409).json({ error: "Shipment is already cancelled." });
    }
    if (!canTransitionShipmentStatus(ship.status as NormalizedShipmentStatus, "CANCELLED")) {
      return res.status(409).json({
        error: `Shipment cannot be cancelled while status is ${ship.status}.`,
      });
    }
    if (!ship.awb) {
      return res.status(409).json({ error: "Shipment has no AWB. Reconcile before cancelling." });
    }

    const result = await cancelDelhiveryShipment(ship.awb);
    const { data: updated } = await supabase
      .from("shipping_shipments")
      .update({
        status: "CANCELLED",
        cancelled_at: new Date().toISOString(),
        cancellation_response: result.response,
      })
      .eq("id", ship.id)
      .select("*")
      .single();

    await writeAudit(supabase, {
      entityType: "shipping_shipments",
      entityId: ship.id,
      action: "shipment_cancelled",
      previousValues: { status: ship.status },
      newValues: { status: "CANCELLED", response: result.response },
      reason,
      actorId: req.user!.id,
    });

    res.json({ shipment: updated, providerResponse: result.response });
  } catch (err) {
    handleErr(res, err);
  }
});

router.put("/shipments/:id/ewaybill", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        ewaybillNumber: z.string().trim().min(6).max(40),
        declarationNumber: z.string().trim().max(40).optional(),
      })
      .parse(req.body);
    const supabase = createServiceClient();
    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("id, awb")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ship?.awb) return res.status(404).json({ error: "Shipment with AWB not found." });

    const r = await updateDelhiveryEwaybill({
      awb: ship.awb,
      ewaybillNumber: body.ewaybillNumber,
      declarationNumber: body.declarationNumber,
    });
    await supabase
      .from("shipping_shipments")
      .update({ ewaybill_number: body.ewaybillNumber })
      .eq("id", ship.id);
    res.json({ ok: true, providerResponse: r.response });
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// LABELS, DOCUMENTS, TRACKING & PICKUPS
// ============================================

router.post("/shipments/:id/label", requireAdmin, async (req, res) => {
  try {
    const pdfSize = req.body?.pdfSize === "A4" ? "A4" : "4R";
    const supabase = createServiceClient();
    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("id, awb")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ship?.awb) return res.status(404).json({ error: "Shipment with AWB not found." });

    const label = await generateDelhiveryLabel({ awb: ship.awb, pdf: true, pdfSize });
    await supabase
      .from("shipping_shipments")
      .update({ label_url: label.pdfDownloadUrl })
      .eq("id", ship.id);
    await supabase.from("shipping_documents").insert({
      shipment_id: ship.id,
      awb: ship.awb,
      doc_type: "LABEL",
      source_url: label.pdfDownloadUrl,
      content_type: "application/pdf",
      provider_response: label.raw,
    });
    res.json(label);
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/shipments/:id/documents/fetch", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        docType: z.enum(["SIGNATURE_URL", "RVP_QC_IMAGE", "EPOD", "SELLER_RETURN_IMAGE"]),
      })
      .parse(req.body);
    const supabase = createServiceClient();
    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("id, awb")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ship?.awb) return res.status(404).json({ error: "Shipment with AWB not found." });

    const doc = await fetchDelhiveryDocument({ awb: ship.awb, docType: body.docType });
    const { data: saved } = await supabase
      .from("shipping_documents")
      .insert({
        shipment_id: ship.id,
        awb: ship.awb,
        doc_type: body.docType,
        source_url: doc.sourceUrl,
        provider_response: doc.response,
      })
      .select("*")
      .single();
    res.json(saved);
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/shipments/:id/sync-tracking", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ship) return res.status(404).json({ error: "Shipment not found" });

    const results = await trackDelhiveryShipments({
      waybills: ship.awb ? [ship.awb] : undefined,
      refIds: !ship.awb ? [ship.client_order_ref] : undefined,
    });

    const summary = results[0];
    if (!summary) {
      return res.json({ synced: false, message: "No tracking data found on Delhivery yet." });
    }

    const patch: Record<string, unknown> = {};
    if (!ship.awb && summary.awb) {
      patch.awb = summary.awb;
      patch.tracking_url = `https://www.delhivery.com/track/package/${encodeURIComponent(summary.awb)}`;
    }
    if (canTransitionShipmentStatus(ship.status as NormalizedShipmentStatus, summary.currentStatus)) {
      patch.status = summary.currentStatus;
      patch.provider_status = summary.providerStatus;
      patch.provider_status_type = summary.providerStatusType;
      patch.provider_nsl_code = summary.nslCode;
      patch.provider_last_location = summary.lastLocation;
      patch.provider_last_instructions = summary.instructions;
      patch.provider_last_scan_at = summary.lastScanAt;
    }

    if (Object.keys(patch).length > 0) {
      await supabase.from("shipping_shipments").update(patch).eq("id", ship.id);
    }

    for (const scan of summary.scans) {
      const eventKey = `poll:${summary.awb}:${scan.status}:${scan.occurredAt}:${scan.location || ""}`;
      await supabase.from("shipping_shipment_events").upsert(
        {
          shipment_id: ship.id,
          awb: summary.awb,
          event_key: eventKey,
          normalized_status: scan.normalizedStatus,
          provider_status: scan.status,
          provider_status_type: scan.statusType,
          nsl_code: scan.nslCode,
          location: scan.location,
          instructions: scan.instructions,
          source: "tracking_poll",
          occurred_at: Number.isNaN(Date.parse(scan.occurredAt))
            ? new Date().toISOString()
            : new Date(scan.occurredAt).toISOString(),
          raw_payload: scan.raw,
        },
        { onConflict: "event_key" }
      );
    }

    res.json({ synced: true, summary });
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// PICKUP REQUESTS (BATCHED)
// ============================================

router.get("/pickups", requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await createServiceClient()
      .from("shipping_pickup_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) {
      if (isMissingShippingSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/pickups", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        warehouseId: z.string().uuid().optional(),
        pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        pickupTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
        shipmentIds: z.array(z.string().uuid()).min(1).max(200),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const warehouse = body.warehouseId
      ? (await supabase.from("shipping_warehouses").select("*").eq("id", body.warehouseId).maybeSingle()).data
      : await getDefaultWarehouse(supabase);

    if (!warehouse) return res.status(400).json({ error: "Select an active pickup warehouse." });

    const normalizedTime = body.pickupTime.length === 5 ? `${body.pickupTime}:00` : body.pickupTime;

    // Duplicate guard: avoid duplicate active pickup request for same warehouse + date
    const { data: existingPickup } = await supabase
      .from("shipping_pickup_requests")
      .select("*")
      .eq("pickup_location_name", warehouse.warehouse_name)
      .eq("pickup_date", body.pickupDate)
      .in("status", ["requested", "confirmed"])
      .maybeSingle();

    if (existingPickup) {
      return res.status(409).json({
        error: `An active pickup request already exists for ${warehouse.warehouse_name} on ${body.pickupDate}.`,
        pickup: existingPickup,
      });
    }

    const r = await createDelhiveryPickupRequest({
      pickupLocation: warehouse.warehouse_name,
      pickupDate: body.pickupDate,
      pickupTime: normalizedTime,
      expectedPackageCount: body.shipmentIds.length,
    });

    const { data: saved, error } = await supabase
      .from("shipping_pickup_requests")
      .insert({
        provider_code: "delhivery",
        warehouse_id: warehouse.id,
        pickup_location_name: warehouse.warehouse_name,
        pickup_date: body.pickupDate,
        pickup_time: normalizedTime,
        expected_package_count: body.shipmentIds.length,
        provider_pickup_id: r.providerPickupId,
        status: "requested",
        request_payload: r.request,
        provider_response: r.response,
        idempotency_key: `pickup:${warehouse.warehouse_name}:${body.pickupDate}`,
        requested_by: req.user!.id,
      })
      .select("*")
      .single();

    if (error) return res.status(400).json({ error: error.message });

    await supabase
      .from("shipping_shipments")
      .update({ pickup_request_id: saved.id, status: "PICKUP_PENDING" })
      .in("id", body.shipmentIds)
      .in("status", ["MANIFESTED", "NOT_PICKED"]);

    res.status(201).json(saved);
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// NDR MANAGEMENT
// ============================================

router.get("/ndr", requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await createServiceClient()
      .from("shipping_ndr_records")
      .select("*, shipment:shipping_shipments(id, awb, status, order_id, provider_nsl_code, provider_last_instructions)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingShippingSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/ndr/:id/action", requireAdmin, async (req, res) => {
  try {
    const body = z.object({ action: z.enum(["RE-ATTEMPT", "PICKUP_RESCHEDULE"]) }).parse(req.body);
    const supabase = createServiceClient();
    const { data: ndr } = await supabase
      .from("shipping_ndr_records")
      .select("*, shipment:shipping_shipments(status, provider_nsl_code)")
      .eq("id", req.params.id)
      .maybeSingle();

    if (!ndr) return res.status(404).json({ error: "NDR record not found" });
    const ship = ndr.shipment as { status?: string; provider_nsl_code?: string | null } | null;
    const eligible = getEligibleNdrActions({
      nslCode: ndr.nsl_code || ship?.provider_nsl_code,
      attemptCount: ndr.attempt_count || 1,
      currentStatus: ship?.status || "EXCEPTION",
    });

    if (!eligible.includes(body.action)) {
      return res.status(409).json({
        error: `Action ${body.action} is not eligible for AWB ${ndr.awb} right now. Eligible: ${eligible.join(", ") || "none"}.`,
      });
    }

    const r = await submitDelhiveryNdrAction({ awb: ndr.awb, action: body.action });
    const { data: updated } = await supabase
      .from("shipping_ndr_records")
      .update({
        action_requested: body.action,
        eligible_actions: eligible,
        upl_id: r.uplId,
        upl_status: "submitted",
        request_payload: r.request,
        provider_response: r.response,
        requested_by: req.user!.id,
      })
      .eq("id", ndr.id)
      .select("*")
      .single();

    res.json({
      message: "NDR action submitted asynchronously. Check UPL status to confirm processing result.",
      record: updated,
    });
  } catch (err) {
    handleErr(res, err);
  }
});

router.get("/ndr/:id/upl-status", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const { data: ndr } = await supabase
      .from("shipping_ndr_records")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ndr?.upl_id) return res.status(404).json({ error: "No UPL ID recorded for this NDR." });

    const status = await checkNdrUplStatus(ndr.upl_id);
    const { data: updated } = await supabase
      .from("shipping_ndr_records")
      .update({
        upl_status: status.status,
        upl_response: status.response,
        ...(status.status === "success" ? { resolved_at: new Date().toISOString() } : {}),
      })
      .eq("id", ndr.id)
      .select("*")
      .single();

    res.json({ status: status.status, record: updated });
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// RTO INSPECTION & RETURNS (RVP / REPLACEMENT)
// ============================================

router.post("/shipments/:id/rto-inspect", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        restock: z.boolean(),
        notes: z.string().max(400).optional(),
        rtoChargeRupees: z.number().min(0).optional(),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ship) return res.status(404).json({ error: "Shipment not found" });

    if (body.restock) {
      await supabase.rpc("restore_confirmed_order_inventory", {
        p_order_id: ship.order_id,
        p_reason: "rto_inspection_passed_restocked",
        p_actor_id: req.user!.id,
        p_restock: true,
      });
    }

    const { data: updated } = await supabase
      .from("shipping_shipments")
      .update({
        rto_received_by_warehouse_at: ship.rto_received_by_warehouse_at || new Date().toISOString(),
        rto_inspection_status: body.restock ? "passed_restocked" : "damaged_no_restock",
        ...(body.rtoChargeRupees !== undefined
          ? { rto_charge_paise: rupeesToPaise(body.rtoChargeRupees) }
          : {}),
      })
      .eq("id", ship.id)
      .select("*")
      .single();

    await writeAudit(supabase, {
      entityType: "shipping_shipments",
      entityId: ship.id,
      action: "rto_inspected",
      newValues: { restock: body.restock, notes: body.notes },
      actorId: req.user!.id,
    });
    res.json(updated);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get("/returns", requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await createServiceClient()
      .from("shipping_returns")
      .select("*, order:orders(order_number, total)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingShippingSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    handleErr(res, err);
  }
});

// ============================================
// WEBHOOK LOGS & MANUAL REPROCESSING
// ============================================

router.get("/webhooks/logs", requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await createServiceClient()
      .from("shipping_webhook_events")
      .select("id, webhook_type, awb, auth_valid, processing_status, attempt_count, error_message, received_at, processed_at")
      .order("received_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingShippingSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post("/webhooks/logs/:id/retry", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const { data: ev } = await supabase
      .from("shipping_webhook_events")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!ev) return res.status(404).json({ error: "Webhook event not found" });

    await supabase
      .from("shipping_webhook_events")
      .update({ attempt_count: (ev.attempt_count || 0) + 1 })
      .eq("id", ev.id);

    const result =
      ev.webhook_type === "scan"
        ? await processScanWebhookEvent(supabase, ev.id, ev.payload as Record<string, unknown>)
        : await processDocumentWebhookEvent(supabase, ev.id, ev.payload as Record<string, unknown>);

    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

export default router;
