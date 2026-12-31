import { delhiveryRequest } from "./delhivery.client";
import { DelhiveryError } from "./delhivery.types";

/**
 * Official Delhivery Generate Shipping Label / Packing Slip API:
 *   GET /api/p/packing_slip?wbns=<AWB>&pdf=true&pdf_size=4R
 * Never creates fake local labels when Delhivery returns an error.
 */
export async function generateDelhiveryLabel(params: {
  awb: string;
  pdf?: boolean;
  pdfSize?: "4R" | "A4";
}) {
  const awb = params.awb.trim();
  if (!awb) {
    throw new DelhiveryError("AWB is required to generate a shipping label.", 400, "MISSING_AWB");
  }
  const { data } = await delhiveryRequest<{
    packages?: Array<{ pdf_download_link?: string; wbn?: string; [k: string]: unknown }>;
    packages_found?: number;
  }>({
    method: "GET",
    path: "/api/p/packing_slip",
    query: {
      wbns: awb,
      pdf: params.pdf !== false ? "true" : "false",
      pdf_size: params.pdfSize || "4R",
    },
    retryable: true,
  });

  const pkg = data?.packages?.[0];
  if (!pkg) {
    throw new DelhiveryError(
      `No shipping label returned by Delhivery for AWB ${awb}.`,
      404,
      "LABEL_NOT_FOUND",
      data
    );
  }
  return {
    awb,
    pdfDownloadUrl: pkg.pdf_download_link || null,
    raw: data,
  };
}
