import type { SupabaseClient } from "@supabase/supabase-js";
import { delhiveryRequest } from "./delhivery.client";
import { isDelhiveryConfigured } from "./delhivery.config";
import type { DelhiveryShippingMode } from "./delhivery.types";

export interface TatResult {
  originPincode: string;
  destinationPincode: string;
  shippingMode: DelhiveryShippingMode;
  estimatedDays: number | null;
  expectedDeliveryDate: string | null;
  available: boolean;
  source: "delhivery_live" | "cache" | "unavailable";
  message?: string;
}

export async function getExpectedTat(
  supabase: SupabaseClient | null,
  params: {
    originPincode: string;
    destinationPincode: string;
    shippingMode?: DelhiveryShippingMode;
  }
): Promise<TatResult> {
  const mode: DelhiveryShippingMode = params.shippingMode || "Surface";
  const origin = params.originPincode.trim();
  const dest = params.destinationPincode.trim();

  if (!/^[0-9]{6}$/.test(origin) || !/^[0-9]{6}$/.test(dest)) {
    return {
      originPincode: origin,
      destinationPincode: dest,
      shippingMode: mode,
      estimatedDays: null,
      expectedDeliveryDate: null,
      available: false,
      source: "unavailable",
      message: "Valid 6-digit origin and destination PIN codes are required.",
    };
  }

  if (supabase) {
    const { data: cached } = await supabase
      .from("shipping_rate_quotes")
      .select("*")
      .eq("provider_code", "delhivery")
      .eq("quote_type", "tat")
      .eq("origin_pincode", origin)
      .eq("destination_pincode", dest)
      .eq("shipping_mode", mode)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (cached) {
      const days = typeof cached.estimated_tat_days === "number" ? cached.estimated_tat_days : null;
      return {
        originPincode: origin,
        destinationPincode: dest,
        shippingMode: mode,
        estimatedDays: days,
        expectedDeliveryDate: days
          ? new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10)
          : null,
        available: days !== null,
        source: "cache",
      };
    }
  }

  if (!isDelhiveryConfigured()) {
    return {
      originPincode: origin,
      destinationPincode: dest,
      shippingMode: mode,
      estimatedDays: null,
      expectedDeliveryDate: null,
      available: false,
      source: "unavailable",
      message: "Delivery estimate unavailable until courier integration is configured.",
    };
  }

  // Official Delhivery Expected TAT API: GET /api/dc/expected_tat
  const mot = mode === "Express" ? "E" : "S";
  const { data } = await delhiveryRequest<{
    data?: { tat?: number; expected_delivery_date?: string };
    success?: boolean;
  }>({
    method: "GET",
    path: "/api/dc/expected_tat",
    query: {
      origin_pin: origin,
      destination_pin: dest,
      mot,
      pdt: "B2C",
    },
    retryable: true,
  });

  const rawTat = Number(data?.data?.tat);
  const estimatedDays = Number.isFinite(rawTat) && rawTat > 0 ? Math.round(rawTat) : null;
  const expectedDeliveryDate =
    data?.data?.expected_delivery_date ||
    (estimatedDays ? new Date(Date.now() + estimatedDays * 86400_000).toISOString().slice(0, 10) : null);

  if (supabase && estimatedDays !== null) {
    await supabase
      .from("shipping_rate_quotes")
      .insert({
        provider_code: "delhivery",
        quote_type: "tat",
        origin_pincode: origin,
        destination_pincode: dest,
        shipping_mode: mode,
        estimated_tat_days: estimatedDays,
        response_payload: data,
        expires_at: new Date(Date.now() + 6 * 3600_000).toISOString(),
      })
      .then(() => undefined, () => undefined);
  }

  return {
    originPincode: origin,
    destinationPincode: dest,
    shippingMode: mode,
    estimatedDays,
    expectedDeliveryDate,
    available: estimatedDays !== null,
    source: estimatedDays !== null ? "delhivery_live" : "unavailable",
  };
}
