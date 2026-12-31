import { Router } from "express";
import { createServiceClient } from "../lib/supabase";
import { archiveAndProcessWebhook, verifyDelhiveryWebhookAuth } from "../lib/delhivery";

const router = Router();

/**
 * Separate Delhivery Scan Push webhook endpoint:
 *   POST /api/webhooks/delhivery/scan
 */
router.post("/scan", async (req, res) => {
  try {
    const auth = verifyDelhiveryWebhookAuth({
      webhookType: "scan",
      headers: req.headers as Record<string, unknown>,
      query: req.query as Record<string, unknown>,
    });

    const payload =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};

    const result = await archiveAndProcessWebhook({
      supabase: createServiceClient(),
      webhookType: "scan",
      headers: req.headers as Record<string, unknown>,
      payload,
      authValid: auth.valid,
      authReason: auth.reason,
    });

    if (!auth.valid) {
      return res.status(401).json({ ok: false, error: auth.reason || "Unauthorized webhook" });
    }
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    console.error("[delhivery-webhook] scan error:", err instanceof Error ? err.message : String(err));
    return res.status(500).json({ ok: false, error: "Webhook processing error" });
  }
});

/**
 * Separate Delhivery Document / POD Push webhook endpoint:
 *   POST /api/webhooks/delhivery/document
 */
router.post("/document", async (req, res) => {
  try {
    const auth = verifyDelhiveryWebhookAuth({
      webhookType: "document",
      headers: req.headers as Record<string, unknown>,
      query: req.query as Record<string, unknown>,
    });

    const payload =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};

    const result = await archiveAndProcessWebhook({
      supabase: createServiceClient(),
      webhookType: "document",
      headers: req.headers as Record<string, unknown>,
      payload,
      authValid: auth.valid,
      authReason: auth.reason,
    });

    if (!auth.valid) {
      return res.status(401).json({ ok: false, error: auth.reason || "Unauthorized webhook" });
    }
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    console.error("[delhivery-webhook] document error:", err instanceof Error ? err.message : String(err));
    return res.status(500).json({ ok: false, error: "Webhook processing error" });
  }
});

export default router;
