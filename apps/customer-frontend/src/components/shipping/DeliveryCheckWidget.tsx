"use client";

import { FormEvent, useState } from "react";
import { MapPin, Truck, AlertCircle, CheckCircle2 } from "lucide-react";
import { customerApi } from "@/lib/api";

type ServiceabilityPayload = {
  pincode: string;
  serviceable: boolean;
  prepaid: boolean;
  cod: boolean;
  city: string | null;
  reason: string | null;
  source: string;
};

type TatPayload = {
  available: boolean;
  estimatedDays: number | null;
  expectedDeliveryDate: string | null;
};

export default function DeliveryCheckWidget() {
  const [pincode, setPincode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    svc: ServiceabilityPayload;
    tat: TatPayload;
  } | null>(null);

  async function onCheck(e: FormEvent) {
    e.preventDefault();
    const clean = pincode.replace(/[^0-9]/g, "").slice(0, 6);
    if (clean.length !== 6) {
      setError("Enter a valid 6-digit Indian PIN code.");
      return;
    }
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const [svc, tat] = await Promise.all([
        customerApi<ServiceabilityPayload>(`/api/shipping/serviceability?pincode=${clean}`),
        customerApi<TatPayload>(`/api/shipping/tat?destinationPincode=${clean}`).catch(() => ({
          available: false,
          estimatedDays: null,
          expectedDeliveryDate: null,
        })),
      ]);
      setResult({ svc, tat });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check delivery availability.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-xl border border-charcoal-100 bg-cream-50 p-4 mb-6 space-y-2.5">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-charcoal-700">
        <MapPin className="w-3.5 h-3.5 text-gold-600" />
        Check Delivery &amp; COD Availability
      </div>
      <form onSubmit={onCheck} className="flex gap-2">
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          placeholder="Enter 6-digit PIN code"
          value={pincode}
          onChange={(e) => setPincode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
          className="flex-1 rounded-lg border border-charcoal-200 bg-white px-3 py-2 text-sm outline-none focus:border-gold-500"
        />
        <button
          type="submit"
          disabled={loading}
          className="mgk-btn mgk-btn-primary text-xs px-4 py-2 whitespace-nowrap"
        >
          {loading ? "Checking…" : "Check"}
        </button>
      </form>
      {error && (
        <p className="text-xs text-red-600 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {error}
        </p>
      )}
      {result && (
        <div className="text-xs space-y-1 pt-1">
          {!result.svc.serviceable ? (
            <p className="text-red-700 flex items-center gap-1.5 font-medium">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {result.svc.reason || "Delivery is currently unavailable for this PIN code."}
            </p>
          ) : (
            <>
              <p className="text-emerald-700 flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                Delivery available to {result.svc.city ? `${result.svc.city} (${result.svc.pincode})` : result.svc.pincode}
              </p>
              <p className="text-charcoal-600">
                Payment: {result.svc.prepaid ? "Prepaid available" : "Prepaid unavailable"} ·{" "}
                {result.svc.cod ? "COD available" : "COD unavailable"}
              </p>
              {result.tat.available && result.tat.estimatedDays && (
                <p className="text-charcoal-700 flex items-center gap-1.5 font-medium">
                  <Truck className="w-3.5 h-3.5 text-gold-600 shrink-0" />
                  Estimated delivery: {result.tat.estimatedDays} day(s)
                  {result.tat.expectedDeliveryDate ? ` (by ${result.tat.expectedDeliveryDate})` : ""}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
