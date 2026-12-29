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
