import { delhiveryRequest } from "./delhivery.client";
import { DelhiveryError } from "./delhivery.types";

export type NdrAction = "RE-ATTEMPT" | "PICKUP_RESCHEDULE";

/**
 * Conservative eligibility check based on documented Delhivery NDR NSL rules.
 * Actions are NOT universally allowed for every shipment.
 */
export function getEligibleNdrActions(params: {
  nslCode?: string | null;
  attemptCount: number;
  currentStatus: string;
}): NdrAction[] {
  if (["DELIVERED", "CANCELLED", "RTO_DELIVERED", "LOST"].includes(params.currentStatus)) {
    return [];
  }
  const nsl = (params.nslCode || "").toUpperCase();
  const actions: NdrAction[] = [];

  // Re-attempt permitted on standard undelivered/unavailable attempts (max 3 attempts policy)
  if (
    params.attemptCount < 3 &&
    ["DELIVERY_ATTEMPTED", "EXCEPTION"].includes(params.currentStatus) &&
    !["EOD-108", "EOD-16", "ST-108"].includes(nsl)
  ) {
    actions.push("RE-ATTEMPT");
  }
  // Pickup reschedule permitted when pickup failed / not picked
  if (["NOT_PICKED", "PICKUP_PENDING"].includes(params.currentStatus)) {
    actions.push("PICKUP_RESCHEDULE");
  }
  return actions;
}

/**
 * Official Delhivery NDR Action API (ASYNCHRONOUS):
 *   POST /api/p/update
 * Returns a UPL ID — caller MUST poll checkNdrUplStatus(uplId) before treating action as succeeded.
 */
export async function submitDelhiveryNdrAction(params: {
  awb: string;
  action: NdrAction;
}) {
  const body = {
    data: [
      {
        waybill: params.awb.trim(),
        act: params.action,
      },
    ],
  };

  const { data } = await delhiveryRequest<{
    request_id?: string;
    upl_id?: string;
    [k: string]: unknown;
  }>({
    method: "POST",
    path: "/api/p/update",
    jsonBody: body,
    retryable: false,
  });

  const uplId = data?.request_id || data?.upl_id || null;
  if (!uplId) {
    throw new DelhiveryError(
      "Delhivery did not return an async request/UPL ID for the NDR action.",
      502,
      "DELHIVERY_NDR_NO_UPL",
      data
    );
  }

  return {
    uplId: String(uplId),
    request: body,
    response: data,
  };
}

/**
 * Official Delhivery GET NDR Status API:
 *   GET /api/cmu/get_upl_status/<UPL_ID>
 */
export async function checkNdrUplStatus(uplId: string) {
  const cleanId = uplId.trim();
  const { data } = await delhiveryRequest<{
    status?: string;
    processed?: boolean;
    failed_wbns?: string[];
    success_wbns?: string[];
    [k: string]: unknown;
  }>({
    method: "GET",
    path: `/api/cmu/get_upl_status/${encodeURIComponent(cleanId)}`,
    retryable: true,
  });

  const rawStatus = String(data?.status || "").toLowerCase();
  let normalized: "processing" | "success" | "failed" = "processing";
  if (rawStatus.includes("complete") || rawStatus.includes("success")) {
    normalized = (data?.failed_wbns?.length || 0) > 0 && !(data?.success_wbns?.length)
      ? "failed"
      : "success";
  } else if (rawStatus.includes("fail") || rawStatus.includes("error")) {
    normalized = "failed";
  }

  return {
    uplId: cleanId,
    status: normalized,
    response: data,
  };
}
