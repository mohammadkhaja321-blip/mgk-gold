import { delhiveryRequest } from "./delhivery.client";
import { DelhiveryError, type DelhiveryPaymentMode, type DelhiveryShippingMode } from "./delhivery.types";

export interface ShipmentManifestInput {
  /** Must match Delhivery registered warehouse name EXACTLY */
  pickupLocationName: string;
  orderNumber: string;
  clientOrderRef: string;
  customerName: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  country?: string;
  phone: string;
  paymentMode: DelhiveryPaymentMode;
  shippingMode: DelhiveryShippingMode;
  totalAmountRupees: number;
  /** Must be 0 for Prepaid/Pickup/REPL; exact order collectible rupees for COD */
  codAmountRupees: number;
  productDescription: string;
  quantity: number;
  /** Packed parcel weight in grams (NEVER products.net_quantity!) */
  actualWeightGrams: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
  sellerInvoiceNumber?: string;
  hsnCode?: string;
  ewaybillNumber?: string;
  returnName?: string;
  returnAddress?: string;
  returnCity?: string;
  returnState?: string;
  returnPincode?: string;
  returnCountry?: string;
  /** Leave empty for dynamic AWB generation; pass pre-fetched waybill for MPS */
  waybill?: string;
  isMps?: boolean;
  masterAwb?: string;
}

/** Clean characters that break Delhivery's raw form-urlencoded JSON payload parser */
function cleanText(value: string | undefined | null, maxLen = 250): string {
  return String(value || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[&=%#;]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Official Delhivery Shipment Manifestation API (CMU):
 *   POST /api/cmu/create.json
 *   Content-Type: application/x-www-form-urlencoded
 *   Body: format=json&data=<URL-encoded JSON>
 *
 * CRITICAL: retryable is FALSE — if a timeout occurs, caller marks shipment
 * PENDING_RECONCILIATION and queries tracking by ref_ids before retrying.
 */
export async function manifestDelhiveryShipment(input: ShipmentManifestInput) {
  if (input.paymentMode === "Prepaid" && input.codAmountRupees > 0) {
    throw new DelhiveryError(
      "Prepaid shipments cannot have a non-zero COD collection amount.",
      400,
      "INVALID_COD_FOR_PREPAID"
    );
  }
  if (input.paymentMode === "COD" && input.codAmountRupees <= 0) {
    throw new DelhiveryError(
      "COD shipments must specify a positive COD collection amount.",
      400,
      "INVALID_COD_AMOUNT"
    );
  }

  const shipmentPayload: Record<string, unknown> = {
    name: cleanText(input.customerName, 120),
    add: cleanText(input.addressLine, 250),
    pin: input.pincode.trim(),
    city: cleanText(input.city, 80),
    state: cleanText(input.state, 80),
    country: cleanText(input.country || "India", 40),
    phone: input.phone.replace(/[^0-9]/g, "").slice(-10),
    order: cleanText(input.clientOrderRef, 60),
    payment_mode: input.paymentMode,
    products_desc: cleanText(input.productDescription, 200),
    hsn_code: cleanText(input.hsnCode || "", 20),
    cod_amount: input.paymentMode === "COD" ? Number(input.codAmountRupees.toFixed(2)) : 0,
    total_amount: Number(input.totalAmountRupees.toFixed(2)),
    order_date: new Date().toISOString().slice(0, 19).replace("T", " "),
    quantity: String(Math.max(1, Math.floor(input.quantity))),
    waybill: input.waybill?.trim() || "",
    shipment_width: Number(input.breadthCm),
    shipment_height: Number(input.heightCm),
    shipment_length: Number(input.lengthCm),
    weight: Math.max(1, Math.round(input.actualWeightGrams)),
    seller_inv: cleanText(input.sellerInvoiceNumber || input.orderNumber, 50),
    shipping_mode: input.shippingMode,
    address_type: "home",
    return_name: cleanText(input.returnName || input.pickupLocationName, 100),
    return_add: cleanText(input.returnAddress || "", 250),
    return_city: cleanText(input.returnCity || "", 80),
    return_state: cleanText(input.returnState || "", 80),
    return_pin: (input.returnPincode || "").trim(),
    return_country: cleanText(input.returnCountry || "India", 40),
    ...(input.ewaybillNumber ? { ewaybill: cleanText(input.ewaybillNumber, 40) } : {}),
    ...(input.isMps && input.masterAwb ? { mps_amount: Number(input.totalAmountRupees.toFixed(2)), master_id: input.masterAwb } : {}),
  };

  const payloadObj = {
    shipments: [shipmentPayload],
    pickup_location: {
      name: input.pickupLocationName,
    },
  };

  const formBody = `format=json&data=${encodeURIComponent(JSON.stringify(payloadObj))}`;

  const { data } = await delhiveryRequest<{
    success?: boolean;
    rmk?: string;
    packages?: Array<{
      waybill?: string;
      status?: string;
      remarks?: string[];
      refnum?: string;
      payment?: string;
      cod_amount?: number;
    }>;
  }>({
    method: "POST",
    path: "/api/cmu/create.json",
    formBody,
    contentType: "application/x-www-form-urlencoded",
    retryable: false,
  });

  const pkg = data?.packages?.[0];
  const waybill = pkg?.waybill?.trim() || "";
  const isSuccess = Boolean(data?.success) && Boolean(waybill) && pkg?.status?.toLowerCase() !== "fail";

  if (!isSuccess) {
    const reason =
      (pkg?.remarks && pkg.remarks.join("; ")) ||
      data?.rmk ||
      "Delhivery rejected shipment manifestation.";
    throw new DelhiveryError(reason, 422, "DELHIVERY_MANIFEST_REJECTED", data);
  }

  return {
    awb: waybill,
    request: payloadObj,
    response: data,
  };
}

/**
 * Official Delhivery Shipment Updation API:
 *   POST /api/p/edit
 */
export async function updateDelhiveryShipment(params: {
  awb: string;
  name?: string;
  phone?: string;
  add?: string;
  weightGrams?: number;
  lengthCm?: number;
  breadthCm?: number;
  heightCm?: number;
  codAmountRupees?: number;
  pt?: "Pre-paid" | "COD";
}) {
  const body: Record<string, unknown> = { waybill: params.awb.trim() };
  if (params.name) body.name = cleanText(params.name, 120);
  if (params.phone) body.phone = params.phone.replace(/[^0-9]/g, "").slice(-10);
  if (params.add) body.add = cleanText(params.add, 250);
  if (params.weightGrams) body.gm = Math.max(1, Math.round(params.weightGrams));
  if (params.lengthCm) body.shipment_length = params.lengthCm;
  if (params.breadthCm) body.shipment_width = params.breadthCm;
  if (params.heightCm) body.shipment_height = params.heightCm;
  if (params.codAmountRupees !== undefined) body.cod = Number(params.codAmountRupees.toFixed(2));
  if (params.pt) body.pt = params.pt;

  const { data } = await delhiveryRequest<Record<string, unknown>>({
    method: "POST",
    path: "/api/p/edit",
    jsonBody: body,
    retryable: false,
  });
  return { request: body, response: data };
}

/**
 * Official Delhivery Shipment Cancellation API:
 *   POST /api/p/edit with { waybill, cancellation: "true" }
 */
export async function cancelDelhiveryShipment(awb: string) {
  const body = { waybill: awb.trim(), cancellation: "true" };
  const { data } = await delhiveryRequest<{
    status?: boolean | string;
    waybill?: string;
    remark?: string;
    error?: string;
    [k: string]: unknown;
  }>({
    method: "POST",
    path: "/api/p/edit",
    jsonBody: body,
    retryable: false,
  });

  const cancelledOk = data?.status === true || String(data?.status || "").toLowerCase() === "true";
  if (!cancelledOk) {
    throw new DelhiveryError(
      String(data?.remark || data?.error || "Delhivery rejected shipment cancellation."),
      422,
      "DELHIVERY_CANCEL_REJECTED",
      data
    );
  }
  return { request: body, response: data };
}

/**
 * Official Delhivery E-Waybill Update API:
 *   PUT /api/rest/ewaybill/<AWB>/
 */
export async function updateDelhiveryEwaybill(params: {
  awb: string;
  ewaybillNumber: string;
  declarationNumber?: string;
}) {
  const body = {
    data: [
      {
        ewbn: params.ewaybillNumber.trim(),
        ...(params.declarationNumber ? { dcn: params.declarationNumber.trim() } : {}),
      },
    ],
  };
  const { data } = await delhiveryRequest<Record<string, unknown>>({
    method: "PUT",
    path: `/api/rest/ewaybill/${encodeURIComponent(params.awb.trim())}/`,
    jsonBody: body,
    retryable: false,
  });
  return { request: body, response: data };
}
