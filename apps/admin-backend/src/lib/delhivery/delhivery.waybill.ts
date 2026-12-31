import { delhiveryRequest } from "./delhivery.client";
import { DelhiveryError } from "./delhivery.types";

/**
 * Official Delhivery Fetch WayBill API:
 *   GET /waybill/api/bulk/json/?count=N   (or /waybill/api/fetch/json/ for single)
 * Used for pre-fetched AWBs (required for MPS). Normal single-box shipments can
 * leave waybill blank so Delhivery auto-generates it during manifestation.
 */
export async function fetchWaybills(count = 1): Promise<string[]> {
  const safeCount = Math.max(1, Math.min(100, Math.floor(count)));
  const path = safeCount === 1 ? "/waybill/api/fetch/json/" : "/waybill/api/bulk/json/";
  const { data } = await delhiveryRequest<string | string[]>({
    method: "GET",
    path,
    query: safeCount === 1 ? undefined : { count: safeCount },
    retryable: false,
  });

  if (Array.isArray(data)) {
    return data.map((w) => String(w).trim()).filter(Boolean);
  }
  if (typeof data === "string") {
    return data
      .split(",")
      .map((w) => w.replace(/["']/g, "").trim())
      .filter(Boolean);
  }
  throw new DelhiveryError("Unexpected response from Delhivery Waybill API.", 502, "DELHIVERY_WAYBILL_ERROR", data);
}
