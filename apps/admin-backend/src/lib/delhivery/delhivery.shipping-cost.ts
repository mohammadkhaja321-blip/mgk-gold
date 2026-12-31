import { delhiveryRequest } from "./delhivery.client";
import type { DelhiveryPaymentMode, DelhiveryShippingMode } from "./delhivery.types";

export interface ShippingCostInput {
  originPincode: string;
  destinationPincode: string;
  shippingMode: DelhiveryShippingMode;
  paymentMode: DelhiveryPaymentMode;
  actualWeightGrams: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
  shipmentStatus?: "Delivered" | "RTO" | "DTO";
}

export interface ShippingCostResult {
  chargeableWeightGrams: number;
  volumetricWeightGrams: number;
  estimatedCostPaise: number;
  estimatedCostRupees: number;
  raw: unknown;
}

/**
 * Volumetric weight rule for Delhivery B2C Express/Surface:
 *   (L * B * H cm^3) / 5000 kg -> grams = Math.ceil((L * B * H) / 5)
 * Chargeable weight = max(actual_weight_grams, volumetric_weight_grams).
 */
export function calculateChargeableWeightGrams(params: {
  actualWeightGrams: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
}): { volumetricWeightGrams: number; chargeableWeightGrams: number } {
  const vol = Math.ceil((params.lengthCm * params.breadthCm * params.heightCm) / 5);
  return {
    volumetricWeightGrams: Math.max(0, vol),
    chargeableWeightGrams: Math.max(1, Math.round(params.actualWeightGrams), vol),
  };
}

/**
 * Official Delhivery Calculate Shipping Cost API:
 *   GET /api/kinko/v1/invoice/charges/.json
 *
 * NOTE: Estimated cost is strictly separate from customer shipping charge
 * and final actual courier invoice.
 */
export async function calculateDelhiveryShippingCost(
  input: ShippingCostInput
): Promise<ShippingCostResult> {
  const { volumetricWeightGrams, chargeableWeightGrams } = calculateChargeableWeightGrams({
    actualWeightGrams: input.actualWeightGrams,
    lengthCm: input.lengthCm,
    breadthCm: input.breadthCm,
    heightCm: input.heightCm,
  });

  const md = input.shippingMode === "Express" ? "E" : "S";
  const pt = input.paymentMode === "COD" ? "COD" : "Pre-paid";

  const { data } = await delhiveryRequest<Array<{ total_amount?: number }> | { total_amount?: number }>({
    method: "GET",
    path: "/api/kinko/v1/invoice/charges/.json",
    query: {
      md,
      ss: input.shipmentStatus || "Delivered",
      d_pin: input.destinationPincode,
      o_pin: input.originPincode,
      cgm: chargeableWeightGrams,
      pt,
    },
    retryable: true,
  });

  const row = Array.isArray(data) ? data[0] : data;
  const totalAmount = Number(row?.total_amount ?? 0);
  const estimatedCostPaise = Number.isFinite(totalAmount) && totalAmount >= 0 ? Math.round(totalAmount * 100) : 0;

  return {
    chargeableWeightGrams,
    volumetricWeightGrams,
    estimatedCostPaise,
    estimatedCostRupees: estimatedCostPaise / 100,
    raw: data,
  };
}
