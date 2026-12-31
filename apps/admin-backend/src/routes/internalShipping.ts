import crypto from "crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { createServiceClient } from "../lib/supabase";
import {
  checkPincodeServiceability,
  getDelhiveryConfig,
  getExpectedTat,
} from "../lib/delhivery";

const router = Router();

/**
 * Read-only internal bridge consumed by customer-backend so the Delhivery client
 * and API token live ONLY in admin-backend (zero duplication, least privilege).
 */
function requireInternalSecret(req: Request, res: Response, next: NextFunction) {
  const expected = getDelhiveryConfig().internalServiceSecret;
  if (!expected) {
    return res.status(503).json({ error: "Internal shipping bridge is not configured." });
  }
  const provided = String(req.headers["x-internal-service-key"] || "").trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Unauthorized internal request" });
  }
  next();
}

router.get("/serviceability", requireInternalSecret, async (req, res) => {
  try {
    const pincode = String(req.query.pincode || "").trim();
    const result = await checkPincodeServiceability(createServiceClient(), pincode);
    // Return customer-safe subset only (zero raw provider payloads)
    res.json({
      pincode: result.pincode,
      serviceable: result.serviceable,
      prepaid: result.prepaid,
      cod: result.cod,
      embargoed: result.embargoed,
      city: result.city,
      reason: result.reason,
      source: result.source,
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : "Serviceability check failed" });
  }
});

router.get("/tat", requireInternalSecret, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const dest = String(req.query.destinationPincode || "").trim();
    const mode = req.query.mode === "Express" ? "Express" : "Surface";

    const { data: wh } = await supabase
      .from("shipping_warehouses")
      .select("pincode")
      .eq("provider_code", "delhivery")
      .eq("is_active", true)
      .order("is_default", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!wh?.pincode) {
      return res.json({ available: false, estimatedDays: null, expectedDeliveryDate: null });
    }

    const result = await getExpectedTat(supabase, {
      originPincode: wh.pincode,
      destinationPincode: dest,
      shippingMode: mode,
    });

    res.json({
      available: result.available,
      estimatedDays: result.estimatedDays,
      expectedDeliveryDate: result.expectedDeliveryDate,
      shippingMode: result.shippingMode,
    });
  } catch {
    res.json({ available: false, estimatedDays: null, expectedDeliveryDate: null });
  }
});

/** Customer-safe tracking lookup — NEVER returns internal COD, cost, or net_quantity fields */
router.get("/track/:orderId", requireInternalSecret, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const userId = String(req.query.userId || "").trim();
    if (!userId) return res.status(400).json({ error: "userId is required" });

    const { data: order } = await supabase
      .from("orders")
      .select("id, order_number, status")
      .eq("id", req.params.orderId)
      .eq("user_id", userId)
      .maybeSingle();

    if (!order) return res.status(404).json({ error: "Order not found" });

    const { data: ship } = await supabase
      .from("shipping_shipments")
      .select("id, provider_code, awb, status, shipping_mode, tracking_url, estimated_delivery_date, manifested_at, picked_up_at, delivered_at")
      .eq("order_id", order.id)
      .eq("shipment_direction", "forward")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!ship) {
      return res.json({
        orderNumber: order.order_number,
        orderStatus: order.status,
        hasShipment: false,
        timeline: [],
      });
    }

    const { data: events } = await supabase
      .from("shipping_shipment_events")
      .select("normalized_status, location, occurred_at")
      .eq("shipment_id", ship.id)
      .order("occurred_at", { ascending: true });

    res.json({
      orderNumber: order.order_number,
      orderStatus: order.status,
      hasShipment: true,
      courier: "Delhivery",
      awb: ship.awb,
      status: ship.status,
      trackingUrl: ship.tracking_url,
      estimatedDeliveryDate: ship.estimated_delivery_date,
      timeline: (events || []).map((e) => ({
        status: e.normalized_status,
        location: e.location,
        occurredAt: e.occurred_at,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Tracking unavailable" });
  }
});

export default router;
