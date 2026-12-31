/**
 * Unit tests for WhatsApp Cloud API pure helpers.
 * Run with: npx tsx src/lib/whatsapp/whatsapp.test.ts
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  buildMessagePreview,
  extractTemplateVariables,
  getSessionWindowInfo,
  isValidTemplateName,
  isValidWhatsAppPhone,
  normalizeTemplateName,
  normalizeWhatsAppPhone,
  redactSecrets,
  renderTemplatePreview,
  shouldAdvanceMessageStatus,
  verifyMetaSignature,
  verifyTokenMatch,
} from "./whatsapp.utils";

function run() {
  // Phone normalization
  assert.equal(normalizeWhatsAppPhone("+91 98765 43210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("9876543210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("09876543210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("919876543210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("+1 (650) 555-1234"), "16505551234");
  assert.equal(isValidWhatsAppPhone("9876543210"), true);
  assert.equal(isValidWhatsAppPhone("12345"), false);

  // HMAC-SHA256 signature verification
  const secret = "test_app_secret_123";
  const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [] }));
  const validSig = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
  assert.equal(verifyMetaSignature(body, validSig, secret).valid, true);
  assert.equal(verifyMetaSignature(body, "sha256=deadbeef", secret).valid, false);
  assert.equal(verifyMetaSignature(body, undefined, secret).valid, false);
  assert.equal(verifyMetaSignature(body, validSig, "wrong_secret").valid, false);
  assert.equal(verifyMetaSignature(body, validSig, "").valid, false);

  // Verify token timing-safe match
  assert.equal(verifyTokenMatch("my_token", "my_token"), true);
  assert.equal(verifyTokenMatch("my_token", "other_token"), false);
  assert.equal(verifyTokenMatch("short", "longer_token"), false);
  assert.equal(verifyTokenMatch(undefined, "my_token"), false);

  // Monotonic message status progression
  assert.equal(shouldAdvanceMessageStatus("pending", "sent"), true);
  assert.equal(shouldAdvanceMessageStatus("sent", "delivered"), true);
  assert.equal(shouldAdvanceMessageStatus("delivered", "read"), true);
  assert.equal(shouldAdvanceMessageStatus("read", "delivered"), false);
  assert.equal(shouldAdvanceMessageStatus("delivered", "sent"), false);
  assert.equal(shouldAdvanceMessageStatus("delivered", "failed"), false);
  assert.equal(shouldAdvanceMessageStatus("sent", "failed"), true);
  assert.equal(shouldAdvanceMessageStatus("sent", "sent"), false);

  // 24h session window
  const now = Date.parse("2026-12-30T10:00:00Z");
  const openWin = getSessionWindowInfo("2026-12-30T12:30:00Z", now);
  assert.equal(openWin.isOpen, true);
  assert.equal(openWin.remainingLabel, "2h 30m left");
  assert.equal(getSessionWindowInfo("2026-12-30T09:59:00Z", now).isOpen, false);
  assert.equal(getSessionWindowInfo(null, now).isOpen, false);

  // Templates
  assert.deepEqual(extractTemplateVariables("Hi {{2}}, order {{1}} confirmed for {{2}}"), ["1", "2"]);
  assert.equal(normalizeTemplateName("Order Shipped! #1"), "order_shipped_1");
  assert.equal(isValidTemplateName("order_shipped_1"), true);
  assert.equal(isValidTemplateName("Order Shipped"), false);
  assert.equal(
    renderTemplatePreview("Hi {{1}}, order {{2}} shipped", ["Prabhu", "MGK-101"]),
    "Hi Prabhu, order MGK-101 shipped"
  );

  // Secret redaction & previews
  const redacted = redactSecrets("Error with Bearer EAAABBBCCCDDD1234567890 token");
  assert.equal(redacted.includes("EAAABBBCCCDDD"), false);
  assert.equal(buildMessagePreview("image", {}, null), "📷 Image");
  assert.equal(buildMessagePreview("template", { template_name: "hello_world" }, null), "Template: hello_world");

  console.log("PASS: all WhatsApp utility unit tests passed (9 groups).");
}

run();
