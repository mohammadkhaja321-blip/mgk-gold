import type { SupabaseClient } from "@supabase/supabase-js";
import { delhiveryRequest } from "./delhivery.client";
import { isDelhiveryConfigured } from "./delhivery.config";

export interface ServiceabilityResult {
  pincode: string;
  serviceable: boolean;
  prepaid: boolean;
  cod: boolean;
  reversePickup: boolean;
  embargoed: boolean;
  city: string | null;
  stateCode: string | null;
  district: string | null;
  reason: string | null;
  source: "delhivery_live" | "cache" | "unconfigured";
}

const SERVICEABILITY_CACHE_HOURS = 6;

export async function checkPincodeServiceability(
  supabase: SupabaseClient | null,
  pincode: string,
  options?: { bypassCache?: boolean }
): Promise<ServiceabilityResult> {
  const cleanPin = pincode.trim();
  if (!/^[0-9]{6}$/.test(cleanPin)) {
    return {
      pincode: cleanPin,
      serviceable: false,
      prepaid: false,
      cod: false,
      reversePickup: false,
      embargoed: false,
      city: null,
      stateCode: null,
      district: null,
      reason: "Enter a valid 6-digit Indian PIN code.",
      source: "unconfigured",
    };
  }

  // Check cache first
  if (supabase && !options?.bypassCache) {
    const { data: cached } = await supabase
      .from("shipping_rate_quotes")
      .select("*")
      .eq("provider_code", "delhivery")
      .eq("quote_type", "serviceability")
      .eq("destination_pincode", cleanPin)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (cached) {
      const payload = (cached.response_payload || {}) as {
        city?: string | null;
        stateCode?: string | null;
        district?: string | null;
        reason?: string | null;
      };
      return {
        pincode: cleanPin,
        serviceable: Boolean(cached.prepaid_serviceable || cached.cod_serviceable),
        prepaid: Boolean(cached.prepaid_serviceable),
        cod: Boolean(cached.cod_serviceable),
        reversePickup: Boolean(cached.reverse_pickup_serviceable),
        embargoed: Boolean(cached.embargoed),
        city: payload.city || null,
        stateCode: payload.stateCode || null,
        district: payload.district || null,
        reason: payload.reason || null,
        source: "cache",
      };
    }
  }

  if (!isDelhiveryConfigured()) {
    return {
      pincode: cleanPin,
      serviceable: true,
      prepaid: true,
      cod: true,
      reversePickup: false,
      embargoed: false,
      city: null,
      stateCode: null,
      district: null,
      reason: "Delhivery credentials not configured yet; standard checkout enabled.",
      source: "unconfigured",
    };
  }

  // Official Delhivery B2C Pincode Serviceability API: GET /c/api/pin-codes/json/?filter_codes=PIN
  const { data } = await delhiveryRequest<{
    delivery_codes?: Array<{
      postal_code?: {
        pin?: number | string;
        pre_paid?: string;
        cod?: string;
        pickup?: string;
        remarks?: string;
        city?: string;
        state_code?: string;
        district?: string;
      };
    }>;
  }>({
    method: "GET",
    path: "/c/api/pin-codes/json/",
    query: { filter_codes: cleanPin },
    retryable: true,
  });

  const entry = data?.delivery_codes?.[0]?.postal_code;
  const remarks = (entry?.remarks || "").trim();
  const embargoed = /embargo|nsz|non[- ]?serviceable/i.test(remarks);
  const prepaid = Boolean(entry) && !embargoed && String(entry?.pre_paid || "").toUpperCase() === "Y";
  const cod = Boolean(entry) && !embargoed && String(entry?.cod || "").toUpperCase() === "Y";
  const reversePickup = Boolean(entry) && !embargoed && String(entry?.pickup || "").toUpperCase() === "Y";
  const serviceable = prepaid || cod;

  const reason = !entry
    ? "This PIN code is currently not serviceable by Delhivery."
    : embargoed
      ? `Delivery temporarily unavailable: ${remarks}`
      : !cod && prepaid
        ? "Prepaid delivery is available; Cash on Delivery (COD) is not serviceable for this PIN code."
        : !serviceable
          ? "This PIN code is not serviceable for forward delivery."
          : null;

  const result: ServiceabilityResult = {
    pincode: cleanPin,
    serviceable,
    prepaid,
    cod,
    reversePickup,
    embargoed,
    city: entry?.city || null,
    stateCode: entry?.state_code || null,
    district: entry?.district || null,
    reason,
    source: "delhivery_live",
  };

  if (supabase) {
    const expiresAt = new Date(Date.now() + SERVICEABILITY_CACHE_HOURS * 3600_000).toISOString();
    await supabase
      .from("shipping_rate_quotes")
      .insert({
        provider_code: "delhivery",
        quote_type: "serviceability",
        destination_pincode: cleanPin,
        prepaid_serviceable: prepaid,
        cod_serviceable: cod,
        reverse_pickup_serviceable: reversePickup,
        embargoed,
        response_payload: {
          city: result.city,
          stateCode: result.stateCode,
          district: result.district,
          reason: result.reason,
          raw: data,
        },
        expires_at: expiresAt,
      })
      .then(() => undefined, () => undefined);
  }

  return result;
}
