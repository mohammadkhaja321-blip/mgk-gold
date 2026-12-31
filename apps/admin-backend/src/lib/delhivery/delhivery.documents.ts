import { delhiveryRequest } from "./delhivery.client";
import type { DelhiveryDocumentType } from "./delhivery.types";

/**
 * Official Delhivery Download Document API:
 *   GET /api/rest/FetchProformaDocument?doc_type=<TYPE>&waybill=<AWB>
 * Supported document types:
 *   SIGNATURE_URL, RVP_QC_IMAGE, EPOD, SELLER_RETURN_IMAGE
 *
 * NOTE: Account permissions for each doc_type must be verified with Delhivery.
 */
export async function fetchDelhiveryDocument(params: {
  awb: string;
  docType: DelhiveryDocumentType;
}) {
  const { data } = await delhiveryRequest<{
    document?: string;
    url?: string;
    data?: { url?: string; document?: string };
    [k: string]: unknown;
  }>({
    method: "GET",
    path: "/api/rest/FetchProformaDocument",
    query: {
      doc_type: params.docType,
      waybill: params.awb.trim(),
    },
    retryable: true,
  });

  const sourceUrl = data?.url || data?.document || data?.data?.url || data?.data?.document || null;
  return {
    awb: params.awb.trim(),
    docType: params.docType,
    sourceUrl: typeof sourceUrl === "string" ? sourceUrl : null,
    response: data,
  };
}
