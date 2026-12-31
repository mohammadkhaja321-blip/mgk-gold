export type DelhiveryEnv = "staging" | "production";

export type NormalizedShipmentStatus =
  | "PENDING_RECONCILIATION"
  | "CREATED"
  | "MANIFESTED"
  | "PICKUP_PENDING"
  | "PICKED_UP"
  | "NOT_PICKED"
  | "IN_TRANSIT"
  | "AT_DESTINATION_HUB"
  | "OUT_FOR_DELIVERY"
  | "DELIVERY_ATTEMPTED"
  | "DELIVERED"
  | "RTO_INITIATED"
  | "RTO_IN_TRANSIT"
  | "RTO_DELIVERED"
  | "CANCELLED"
  | "LOST"
  | "EXCEPTION";

export type CodFinancialState =
  | "COD_EXPECTED"
  | "COLLECTION_PENDING"
  | "COLLECTION_REPORTED"
  | "COLLECTION_CONFIRMED"
  | "REMITTANCE_PENDING"
  | "REMITTANCE_PROCESSING"
  | "REMITTED"
  | "BANK_CREDIT_PENDING"
  | "BANK_CREDIT_VERIFIED"
  | "DISCREPANCY"
  | "SETTLEMENT_FAILED"
  | "UNDER_REVIEW";

export type DelhiveryPaymentMode = "Prepaid" | "COD" | "Pickup" | "REPL";
export type DelhiveryShippingMode = "Surface" | "Express";
export type DelhiveryDocumentType =
  | "SIGNATURE_URL"
  | "RVP_QC_IMAGE"
  | "EPOD"
  | "SELLER_RETURN_IMAGE";

export const STATUS_RANK: Record<NormalizedShipmentStatus, number> = {
  PENDING_RECONCILIATION: 0,
  CREATED: 10,
  MANIFESTED: 20,
  PICKUP_PENDING: 25,
  NOT_PICKED: 28,
  PICKED_UP: 35,
  IN_TRANSIT: 45,
  AT_DESTINATION_HUB: 55,
  OUT_FOR_DELIVERY: 65,
  DELIVERY_ATTEMPTED: 68,
  EXCEPTION: 60,
  RTO_INITIATED: 80,
  RTO_IN_TRANSIT: 85,
  RTO_DELIVERED: 95,
  DELIVERED: 100,
  CANCELLED: 100,
  LOST: 100,
};

const TERMINAL_STATUSES = new Set<NormalizedShipmentStatus>([
  "DELIVERED",
  "RTO_DELIVERED",
  "CANCELLED",
  "LOST",
]);

/**
 * Monotonic status transition policy:
 * - Never let an older/lower-rank webhook overwrite a newer terminal or progressed state.
 * - Allow DELIVERY_ATTEMPTED <-> OUT_FOR_DELIVERY retries and RTO progression after attempts.
 */
export function canTransitionShipmentStatus(
  current: NormalizedShipmentStatus,
  next: NormalizedShipmentStatus
): boolean {
  if (current === next) return false;
  if (TERMINAL_STATUSES.has(current)) return false;
  if (current === "PENDING_RECONCILIATION") return true;
  if (next === "CANCELLED") return STATUS_RANK[current] <= STATUS_RANK.NOT_PICKED;
  if (next === "LOST") return true;
  if (next === "RTO_INITIATED" && STATUS_RANK[current] >= STATUS_RANK.PICKED_UP) return true;
  if (current === "DELIVERY_ATTEMPTED" && next === "OUT_FOR_DELIVERY") return true;
  if (current === "OUT_FOR_DELIVERY" && next === "DELIVERY_ATTEMPTED") return true;
  if (current === "NOT_PICKED" && (next === "PICKUP_PENDING" || next === "PICKED_UP")) return true;
  if (next === "EXCEPTION") return !TERMINAL_STATUSES.has(current);
  return STATUS_RANK[next] > STATUS_RANK[current];
}

/**
 * Map Delhivery raw Status + StatusType + NSL code to internal normalized status.
 * Raw provider values are ALWAYS preserved alongside this normalized status.
 */
export function normalizeDelhiveryStatus(params: {
  status?: string | null;
  statusType?: string | null;
  nslCode?: string | null;
}): NormalizedShipmentStatus {
  const s = (params.status || "").trim().toLowerCase();
  const t = (params.statusType || "").trim().toUpperCase();
  const nsl = (params.nslCode || "").trim().toUpperCase();

  if (s.includes("cancel") || nsl === "EOD-108") return "CANCELLED";
  if (s.includes("lost")) return "LOST";

  // Return to origin (RTO) states
  if (t === "RT" || s.includes("rto") || s.includes("return to origin")) {
    if (s.includes("deliver") && (s.includes("rto") || t === "DL")) return "RTO_DELIVERED";
    if (s.includes("transit") || s.includes("dispatch") || s.includes("pending")) return "RTO_IN_TRANSIT";
    return "RTO_INITIATED";
  }

  // Terminal delivery
  if ((t === "DL" && s === "delivered") || s === "delivered") return "DELIVERED";
  if (t === "DL" && s.includes("rto")) return "RTO_DELIVERED";

  // Out for delivery & failed delivery attempts (NDR)
  if (s.includes("out for delivery") || (t === "UD" && s.includes("dispatched"))) return "OUT_FOR_DELIVERY";
  if (
    s.includes("undelivered") ||
    s.includes("not attempted") ||
    s.includes("refused") ||
    s.includes("consignee unavailable") ||
    s.includes("incomplete address") ||
    s.includes("delivery attempt") ||
    nsl.startsWith("EOD-")
  ) {
    return "DELIVERY_ATTEMPTED";
  }

  if (s.includes("destination") || s.includes("reached at destination")) return "AT_DESTINATION_HUB";
  if (s.includes("in transit") || s.includes("transit") || s.includes("dispatched")) return "IN_TRANSIT";
  if (s.includes("not picked") || s.includes("pickup failed")) return "NOT_PICKED";
  if (s.includes("picked") || s.includes("collected from")) return "PICKED_UP";
  if (s.includes("pending pickup") || s.includes("scheduled")) return "PICKUP_PENDING";
  if (s.includes("manifest")) return "MANIFESTED";
  if (t === "UD") return "IN_TRANSIT";

  return "EXCEPTION";
}

export class DelhiveryError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 502,
    public readonly code: string = "DELHIVERY_ERROR",
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "DelhiveryError";
  }
}

export function sanitizeSecret(text: string, secret?: string): string {
  let out = text || "";
  if (secret && secret.length > 4) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out.replace(/Token\s+[A-Za-z0-9._-]+/gi, "Token [REDACTED]");
}
