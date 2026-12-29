export type ProductCommissionType = "default" | "custom";

export type CommissionResolution = {
  source: "default" | "custom" | "fixed";
  rate: number;
  label: "Standard Commission" | "Special Product Commission" | "Fixed Per Sale";
  commission_paise: number;
  commission_rupees: number;
};

export function toPaise(rupees: number | string | null | undefined): number {
  const n = Number(rupees ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

/**
 * Centralized single source of truth for resolving a product's effective partner commission.
 * Priority:
 *  1. sales_commission_type === 'fixed' -> fixed per-order reward
 *  2. product.partner_commission_type === 'custom' && percentage != null -> product override
 *  3. global partner_settings.default_commission_rate
 */
export function resolveProductCommission(params: {
  unitPriceRupees: number;
  quantity?: number;
  productCommissionType?: string | null;
  productCommissionPercentage?: number | string | null;
  globalDefaultRate: number;
  salesCommissionType?: "percentage" | "fixed";
  fixedCommissionRupees?: number;
}): CommissionResolution {
  const qty = Math.max(1, Math.floor(params.quantity ?? 1));
  const linePaise = toPaise(params.unitPriceRupees) * qty;

  if (params.salesCommissionType === "fixed") {
    const fixedPaise = toPaise(params.fixedCommissionRupees ?? 0);
    return {
      source: "fixed",
      rate: 0,
      label: "Fixed Per Sale",
      commission_paise: fixedPaise,
      commission_rupees: fromPaise(fixedPaise),
    };
  }

  const customPct =
    params.productCommissionPercentage !== null && params.productCommissionPercentage !== undefined
      ? Number(params.productCommissionPercentage)
      : null;

  if (params.productCommissionType === "custom" && customPct !== null && Number.isFinite(customPct)) {
    const clamped = Math.max(0, Math.min(100, customPct));
    const paise = Math.round((linePaise * clamped) / 100);
    return {
      source: "custom",
      rate: clamped,
      label: "Special Product Commission",
      commission_paise: paise,
      commission_rupees: fromPaise(paise),
    };
  }

  const globalClamped = Math.max(0, Math.min(100, Number(params.globalDefaultRate) || 0));
  const paise = Math.round((linePaise * globalClamped) / 100);
  return {
    source: "default",
    rate: globalClamped,
    label: "Standard Commission",
    commission_paise: paise,
    commission_rupees: fromPaise(paise),
  };
}

export type OrderCommissionLineInput = {
  order_item_id: string;
  product_id: string | null;
  quantity: number;
  total_price_rupees: number;
  product_commission_type?: string | null;
  product_commission_percentage?: number | string | null;
};

export type OrderCommissionLineResult = {
  order_item_id: string;
  product_id: string | null;
  quantity: number;
  gross_line_paise: number;
  discount_share_paise: number;
  eligible_line_paise: number;
  commission_source: "default" | "custom" | "fixed";
  commission_rate: number;
  commission_amount_paise: number;
};

/**
 * Computes per-item partner commissions in strict integer paise with exact
 * proportional discount allocation (last line absorbs rounding remainder).
 */
export function calculateOrderItemCommissions(params: {
  items: OrderCommissionLineInput[];
  orderDiscountRupees: number;
  globalDefaultRate: number;
  salesCommissionType?: "percentage" | "fixed";
  fixedCommissionRupees?: number;
}): {
  lines: OrderCommissionLineResult[];
  total_eligible_paise: number;
  total_commission_paise: number;
  weighted_effective_rate: number;
} {
  const grossList = params.items.map((item) => Math.max(0, toPaise(item.total_price_rupees)));
  const subtotalPaise = grossList.reduce((s, g) => s + g, 0);
  const discountPaise = Math.min(subtotalPaise, Math.max(0, toPaise(params.orderDiscountRupees)));

  let allocatedDiscount = 0;
  let totalEligible = 0;
  let totalCommission = 0;

  const lines: OrderCommissionLineResult[] = params.items.map((item, idx) => {
    const grossPaise = grossList[idx];
    const isLast = idx === params.items.length - 1;
    const discountSharePaise = isLast
      ? Math.max(0, Math.min(grossPaise, discountPaise - allocatedDiscount))
      : subtotalPaise > 0
        ? Math.min(grossPaise, Math.round((discountPaise * grossPaise) / subtotalPaise))
        : 0;
    allocatedDiscount += discountSharePaise;
    const eligiblePaise = Math.max(0, grossPaise - discountSharePaise);

    let source: "default" | "custom" | "fixed";
    let rate = 0;
    let commPaise = 0;

    if (params.salesCommissionType === "fixed") {
      source = "fixed";
      rate = 0;
      commPaise = idx === 0 ? Math.max(0, toPaise(params.fixedCommissionRupees ?? 0)) : 0;
    } else if (
      item.product_commission_type === "custom" &&
      item.product_commission_percentage !== null &&
      item.product_commission_percentage !== undefined &&
      Number.isFinite(Number(item.product_commission_percentage))
    ) {
      source = "custom";
      rate = Math.max(0, Math.min(100, Number(item.product_commission_percentage)));
      commPaise = Math.round((eligiblePaise * rate) / 100);
    } else {
      source = "default";
      rate = Math.max(0, Math.min(100, Number(params.globalDefaultRate) || 0));
      commPaise = Math.round((eligiblePaise * rate) / 100);
    }

    totalEligible += eligiblePaise;
    totalCommission += commPaise;

    return {
      order_item_id: item.order_item_id,
      product_id: item.product_id,
      quantity: item.quantity,
      gross_line_paise: grossPaise,
      discount_share_paise: discountSharePaise,
      eligible_line_paise: eligiblePaise,
      commission_source: source,
      commission_rate: rate,
      commission_amount_paise: commPaise,
    };
  });

  const weightedEffectiveRate =
    totalEligible > 0 ? Number(((totalCommission * 100) / totalEligible).toFixed(2)) : 0;

  return {
    lines,
    total_eligible_paise: totalEligible,
    total_commission_paise: totalCommission,
    weighted_effective_rate: weightedEffectiveRate,
  };
}

export function isMissingCommissionSchemaError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache|could not find/i.test(error.message || "")
  );
}
