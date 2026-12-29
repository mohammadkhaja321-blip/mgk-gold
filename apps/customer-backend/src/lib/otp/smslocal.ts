import { config } from "../../config";
import { formatOtpMessage, type OtpSmsProvider, type SendSmsResult } from "./provider";

/**
 * SMSLocal HTTP API (app.smslocal.in)
 * Requires DLT-approved sender + templateid in production.
 */
export class SmsLocalOtpProvider implements OtpSmsProvider {
  readonly name = "smslocal" as const;

  async sendOtp(phoneE164: string, otp: string): Promise<SendSmsResult> {
    const key = config.smslocalApiKey;
    const sender = config.smslocalSender;
    const templateId = config.smslocalTemplateId;
    const route = config.smslocalRoute;
    const baseUrl = config.smslocalApiUrl;

    if (!key) {
      return { ok: false, provider: "smslocal", error: "SMSLOCAL_API_KEY is not set" };
    }
    if (!sender || !templateId) {
      return {
        ok: false,
        provider: "smslocal",
        error:
          "SMSLOCAL_SENDER and SMSLOCAL_TEMPLATE_ID are required for production SMS (DLT).",
      };
    }

    const number = phoneE164.replace(/^\+91/, "").replace(/\D/g, "");
    const sms = formatOtpMessage(config.smslocalMessageTemplate, otp);

    const url = new URL(baseUrl);
    url.searchParams.set("key", key);
    url.searchParams.set("route", String(route));
    url.searchParams.set("sender", sender);
    url.searchParams.set("number", number);
    url.searchParams.set("sms", sms);
    url.searchParams.set("templateid", templateId);

    try {
      const res = await fetch(url.toString(), { method: "GET" });
      const text = (await res.text()).trim();

      // Success responses are typically a numeric message id; errors are codes like 101–111
      if (/^\d{6,}$/.test(text) || (/^\d+$/.test(text) && Number(text) > 200)) {
        return { ok: true, provider: "smslocal", messageId: text };
      }

      const codeHints: Record<string, string> = {
        "101": "User not recognized (bad API key)",
        "102": "Invalid sender ID (register DLT header)",
        "103": "Invalid contact number",
        "104": "Invalid route (use 1 for transactional OTP)",
        "105": "Message format incorrect / must match DLT template",
        "108": "Insufficient SMS credits",
        "110": "Invalid DLT Template ID or SMS body mismatch",
        "111": "No SMS message / template empty",
      };

      const hint = codeHints[text] || text || `HTTP ${res.status}`;
      return { ok: false, provider: "smslocal", error: `SMSLocal: ${hint}` };
    } catch (err) {
      return {
        ok: false,
        provider: "smslocal",
        error: err instanceof Error ? err.message : "SMSLocal request failed",
      };
    }
  }
}
