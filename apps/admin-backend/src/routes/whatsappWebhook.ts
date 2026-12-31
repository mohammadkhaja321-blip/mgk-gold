/**
 * Public Meta WhatsApp Cloud API Webhook endpoint.
 * Mounted at /api/webhooks/whatsapp
 *
 * - GET: Meta subscription verification challenge (`hub.verify_token`)
 * - POST: HMAC-SHA256 signature verification (`X-Hub-Signature-256` against raw body)
 *         followed by idempotent event processing.
 */
import { Router, type Request } from "express";
import { createServiceClient } from "../lib/supabase";
import {
  getWhatsAppConfig,
  processIncomingWebhook,
  verifyMetaSignature,
  verifyTokenMatch,
} from "../lib/whatsapp";

const router = Router();

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

router.get("/", (req, res) => {
  const cfg = getWhatsAppConfig();
  const mode = typeof req.query["hub.mode"] === "string" ? req.query["hub.mode"] : "";
  const token =
    typeof req.query["hub.verify_token"] === "string" ? req.query["hub.verify_token"] : "";
  const challenge =
    typeof req.query["hub.challenge"] === "string" ? req.query["hub.challenge"] : "";

  if (!cfg.verifyToken) {
    return res.status(503).send("WHATSAPP_VERIFY_TOKEN not configured");
  }

  if (mode === "subscribe" && verifyTokenMatch(token, cfg.verifyToken)) {
    return res.status(200).type("text/plain").send(challenge);
  }

  return res.status(403).send("Verification failed");
});

router.post("/", async (req: RawBodyRequest, res) => {
  const cfg = getWhatsAppConfig();
  const signatureHeader =
    typeof req.headers["x-hub-signature-256"] === "string"
      ? req.headers["x-hub-signature-256"]
      : undefined;

  // Reject unsigned/invalid requests whenever WHATSAPP_APP_SECRET is configured
  // (and fail closed if missing in production).
  if (cfg.appSecret) {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}), "utf8");
    const sigCheck = verifyMetaSignature(rawBody, signatureHeader, cfg.appSecret);
    if (!sigCheck.valid) {
      return res.status(401).json({ ok: false, error: sigCheck.reason || "Invalid signature" });
    }
  } else if (process.env.NODE_ENV === "production") {
    return res
      .status(503)
      .json({ ok: false, error: "WHATSAPP_APP_SECRET is required in production" });
  }

  const payload =
    req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};

  // Always acknowledge quickly with 200 to avoid Meta retry storms on transient downstream issues
  try {
    const result = await processIncomingWebhook(createServiceClient(), {
      payload,
      signatureValid: Boolean(cfg.appSecret),
    });
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    console.error("[whatsapp-webhook]", err instanceof Error ? err.message : String(err));
    return res.status(200).json({ ok: false, error: "Logged processing error" });
  }
});

export default router;
