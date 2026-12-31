"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Phone, ArrowRight, Sparkles, KeyRound } from "lucide-react";
import { Suspense } from "react";
import { applySession, customerApi } from "@/lib/api";

type AuthSessionPayload = {
  access_token: string;
  refresh_token: string;
};

type AuthResponse = {
  session: AuthSessionPayload | null;
  user?: unknown;
  error?: string;
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath =
    searchParams.get("next") || searchParams.get("redirectTo") || "/account";

  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [phone, setPhone] = useState("");
  const [fullName, setFullName] = useState("");
  const [otp, setOtp] = useState("");
  const [debugOtp, setDebugOtp] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  async function finishWithSession(session: AuthSessionPayload) {
    await applySession(session);
    router.replace(nextPath.startsWith("/") ? nextPath : "/account");
    router.refresh();
  }

  async function sendOtp() {
    setLoading(true);
    setError("");
    setInfo("");
    try {
      const data = await customerApi<{
        message?: string;
        debugOtp?: string;
        resendAfterSec?: number;
        phone?: string;
      }>("/api/auth/send-otp", {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      setStep("otp");
      setResendIn(data.resendAfterSec || 60);
      if (data.debugOtp) {
        setDebugOtp(data.debugOtp);
        setOtp(data.debugOtp);
      } else {
        setDebugOtp("");
      }
      setInfo(data.message || "OTP sent. Enter the code below.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send OTP");
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtp() {
    setLoading(true);
    setError("");
    try {
      const data = await customerApi<AuthResponse>("/api/auth/verify-otp", {
        method: "POST",
        body: JSON.stringify({
          phone,
          token: otp,
          fullName: fullName.trim() || undefined,
        }),
      });
      if (!data.session?.access_token || !data.session.refresh_token) {
        throw new Error("Verified but no session returned.");
      }
      await finishWithSession(data.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setLoading(false);
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step === "phone") await sendOtp();
    else await verifyOtp();
  };

  return (
    <div className="min-h-[calc(100vh-200px)] flex items-center justify-center py-12 px-4">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-3xl shadow-elevated p-8 md:p-10 border border-charcoal-100">
          <div className="text-center mb-8">
            <div className="flex items-center justify-center gap-2 mb-4">
              <Sparkles className="w-5 h-5 text-gold-500" />
              <span
                className="text-2xl font-bold mgk-text-gold"
                style={{ fontFamily: "var(--font-display)" }}
              >
                MGK
              </span>
            </div>
            <h1
              className="text-2xl font-bold text-charcoal-900 mb-1"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {step === "otp" ? "Enter OTP" : "Login / Register"}
            </h1>
            <p className="text-sm text-charcoal-500">
              {step === "otp"
                ? `Code sent to +91 ${phone.replace(/\D/g, "").slice(-10)}`
                : "Enter your mobile number — no password needed"}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <p className="text-sm text-burgundy-600 bg-burgundy-50 border border-burgundy-100 rounded-xl px-3 py-2">
                {error}
              </p>
            )}
            {info && (
              <p className="text-sm text-gold-800 bg-gold-50 border border-gold-100 rounded-xl px-3 py-2">
                {info}
              </p>
            )}

            {step === "phone" && (
              <>
                <div>
                  <label className="mgk-label" htmlFor="fullName">
                    Full name <span className="opacity-50">(optional)</span>
                  </label>
                  <input
                    id="fullName"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="mgk-input"
                    placeholder="Your name"
                  />
                </div>
                <div>
                  <label className="mgk-label" htmlFor="phone">
                    Mobile number
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none select-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-charcoal-500 font-medium">
                      +91
                    </span>
                    <input
                      id="phone"
                      type="tel"
                      inputMode="numeric"
                      value={phone}
                      onChange={(e) =>
                        setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                      }
                      className="mgk-input mgk-phone-input"
                      placeholder="98765 43210"
                      required
                      minLength={10}
                      maxLength={10}
                    />
                    <Phone className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-charcoal-400" />
                  </div>
                </div>
              </>
            )}

            {step === "otp" && (
              <div>
                <label className="mgk-label" htmlFor="otp">
                  6-digit OTP
                </label>
                {debugOtp && (
                  <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <p className="font-semibold">Development OTP</p>
                    <p className="mt-1 tracking-[0.35em] text-lg font-bold">{debugOtp}</p>
                  </div>
                )}
                <div className="relative">
                  <input
                    id="otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={otp}
                    onChange={(e) =>
                      setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    className="mgk-input mgk-otp-input tracking-[0.35em] text-center text-lg font-semibold"
                    placeholder="••••••"
                    required
                    minLength={6}
                  />
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-charcoal-400" />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <button
                    type="button"
                    disabled={loading || resendIn > 0}
                    onClick={sendOtp}
                    className="text-gold-600 hover:text-gold-700 font-semibold disabled:opacity-40"
                  >
                    {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend OTP"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep("phone");
                      setOtp("");
                      setDebugOtp("");
                      setInfo("");
                      setError("");
                    }}
                    className="text-charcoal-400 hover:text-charcoal-600"
                  >
                    ← Change number
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              className="mgk-btn mgk-btn-primary w-full mgk-btn-lg mgk-shimmer"
              disabled={loading}
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24">
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                      fill="none"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    />
                  </svg>
                  Please wait…
                </span>
              ) : (
                <>
                  {step === "phone" ? "Send OTP" : "Verify OTP"}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>

        <div className="text-center mt-6">
          <Link
            href="/shop"
            className="text-sm text-charcoal-400 hover:text-gold-600 transition-colors"
          >
            ← Continue Shopping
          </Link>
          <p className="mt-3 text-xs text-charcoal-500">
            Read our{" "}
            <Link
              href="/privacy-policy"
              className="text-burgundy-600 underline underline-offset-4"
            >
              Privacy Policy
            </Link>{" "}
            to learn how account information is used.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[calc(100vh-200px)] flex items-center justify-center text-charcoal-500">
          Loading…
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
