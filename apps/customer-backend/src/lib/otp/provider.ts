import crypto from "crypto";

export type SendSmsResult = {
  ok: boolean;
  provider: "development" | "smslocal";
  messageId?: string;
  error?: string;
  /** Only returned in development so the UI can show a hint */
  debugOtp?: string;
};

export interface OtpSmsProvider {
  readonly name: "development" | "smslocal";
  sendOtp(phoneE164: string, otp: string): Promise<SendSmsResult>;
}

export function hashOtp(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

export function generateOtp(length = 6): string {
  const max = 10 ** length;
  const n = crypto.randomInt(0, max);
  return String(n).padStart(length, "0");
}

/** Normalize Indian mobiles to +91XXXXXXXXXX */
export function normalizeIndianPhone(input: string): string {
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  if (input.trim().startsWith("+") && digits.length >= 10) return `+${digits}`;
  throw new Error("Enter a valid 10-digit Indian mobile number");
}

export function phoneToSyntheticEmail(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, "");
  return `${digits}@phone.mgk.local`;
}

export function formatOtpMessage(template: string, otp: string): string {
  return template.replace(/\{otp\}/gi, otp).replace(/\{#var#\}/gi, otp);
}
