import { createServiceClient } from "../supabase";
import { config } from "../../config";
import { DevelopmentOtpProvider } from "./development";
import { SmsLocalOtpProvider } from "./smslocal";
import {
  generateOtp,
  hashOtp,
  normalizeIndianPhone,
  type OtpSmsProvider,
  type SendSmsResult,
} from "./provider";

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;

type OtpRow = {
  phone: string;
  code_hash: string;
  expires_at: string;
  attempts: number;
  send_count: number;
  window_started_at: string;
  last_sent_at: string;
};

/** Fallback when phone_otps table is not migrated yet (dev only). */
const memoryStore = new Map<string, OtpRow>();
let warnedMissingTable = false;

const ipHits = new Map<string, { count: number; windowStart: number }>();
const IP_MAX_PER_HOUR = 30;

function getProvider(): OtpSmsProvider {
  if (config.otpMode === "production") return new SmsLocalOtpProvider();
  return new DevelopmentOtpProvider();
}

function isMissingTable(message: string) {
  return /phone_otps|schema cache|does not exist/i.test(message);
}

export function checkIpRateLimit(ip: string): void {
  const now = Date.now();
  const row = ipHits.get(ip);
  if (!row || now - row.windowStart > 60 * 60 * 1000) {
    ipHits.set(ip, { count: 1, windowStart: now });
    return;
  }
  if (row.count >= IP_MAX_PER_HOUR) {
    throw new Error("Too many OTP requests from this network. Try again later.");
  }
  row.count += 1;
}

async function readRow(phone: string): Promise<OtpRow | null> {
  const service = createServiceClient();
  const { data, error } = await service
    .from("phone_otps")
    .select("*")
    .eq("phone", phone)
    .maybeSingle();

  if (error) {
    if (isMissingTable(error.message)) {
      if (!warnedMissingTable) {
        console.warn(
          "[otp] phone_otps missing — using in-memory store. Run database/migrations/phone_otp.sql"
        );
        warnedMissingTable = true;
      }
      return memoryStore.get(phone) || null;
    }
    throw new Error(error.message);
  }
  return (data as OtpRow) || null;
}

async function writeRow(row: OtpRow): Promise<void> {
  const service = createServiceClient();
  const { error } = await service.from("phone_otps").upsert(row, { onConflict: "phone" });
  if (error) {
    if (isMissingTable(error.message)) {
      memoryStore.set(row.phone, row);
      return;
    }
    throw new Error(error.message);
  }
}

async function deleteRow(phone: string): Promise<void> {
  memoryStore.delete(phone);
  const service = createServiceClient();
  const { error } = await service.from("phone_otps").delete().eq("phone", phone);
  if (error && !isMissingTable(error.message)) {
    throw new Error(error.message);
  }
}

export async function issuePhoneOtp(rawPhone: string): Promise<{
  phone: string;
  send: SendSmsResult;
  resendAfterSec: number;
}> {
  const phone = normalizeIndianPhone(rawPhone);
  const now = Date.now();
  const existing = await readRow(phone);

  if (existing?.last_sent_at) {
    const last = new Date(existing.last_sent_at).getTime();
    const wait = RESEND_COOLDOWN_MS - (now - last);
    if (wait > 0) {
      throw new Error(`Wait ${Math.ceil(wait / 1000)}s before requesting another OTP.`);
    }
  }

  let sendCount = existing?.send_count || 0;
  let windowStarted = existing?.window_started_at
    ? new Date(existing.window_started_at).getTime()
    : now;

  if (now - windowStarted > 60 * 60 * 1000) {
    sendCount = 0;
    windowStarted = now;
  }

  if (sendCount >= MAX_SENDS_PER_HOUR) {
    throw new Error("OTP limit reached for this number. Try again in an hour.");
  }

  const otp =
    config.otpMode === "development" ? config.otpDevCode : generateOtp(6);

  const provider = getProvider();
  const send = await provider.sendOtp(phone, otp);
  if (!send.ok) {
    throw new Error(send.error || "Failed to send OTP");
  }

  await writeRow({
    phone,
    code_hash: hashOtp(otp),
    expires_at: new Date(now + OTP_TTL_MS).toISOString(),
    attempts: 0,
    send_count: sendCount + 1,
    window_started_at: new Date(windowStarted).toISOString(),
    last_sent_at: new Date(now).toISOString(),
  });

  return { phone, send, resendAfterSec: 60 };
}

export async function verifyPhoneOtp(rawPhone: string, code: string): Promise<string> {
  const phone = normalizeIndianPhone(rawPhone);
  const trimmed = code.replace(/\D/g, "");

  if (config.otpMode === "development" && trimmed === config.otpDevCode) {
    await deleteRow(phone);
    return phone;
  }

  const row = await readRow(phone);
  if (!row) throw new Error("No OTP requested for this number. Tap Send OTP first.");

  if (new Date(row.expires_at).getTime() < Date.now()) {
    await deleteRow(phone);
    throw new Error("OTP expired. Request a new code.");
  }

  if (row.attempts >= MAX_ATTEMPTS) {
    await deleteRow(phone);
    throw new Error("Too many incorrect attempts. Request a new OTP.");
  }

  if (hashOtp(trimmed) !== row.code_hash) {
    await writeRow({ ...row, attempts: row.attempts + 1 });
    const left = MAX_ATTEMPTS - (row.attempts + 1);
    throw new Error(`Incorrect OTP. ${left} attempt(s) left.`);
  }

  await deleteRow(phone);
  return phone;
}
