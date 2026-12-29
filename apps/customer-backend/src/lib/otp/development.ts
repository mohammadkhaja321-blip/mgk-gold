import type { OtpSmsProvider, SendSmsResult } from "./provider";

/** Zero-cost OTP while building — always uses fixed code 123456 (also shown in API). */
export class DevelopmentOtpProvider implements OtpSmsProvider {
  readonly name = "development" as const;

  async sendOtp(phoneE164: string, otp: string): Promise<SendSmsResult> {
    console.log(`[otp:development] ${phoneE164} → ${otp}`);
    return {
      ok: true,
      provider: "development",
      debugOtp: otp,
      messageId: `dev-${Date.now()}`,
    };
  }
}
