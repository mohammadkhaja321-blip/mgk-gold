import { delhiveryRequest } from "./delhivery.client";
import { normalizeDelhiveryStatus, type NormalizedShipmentStatus } from "./delhivery.types";

export interface TrackedScan {
  status: string;
  statusType: string | null;
  nslCode: string | null;
  location: string | null;
  instructions: string | null;
  occurredAt: string;
  normalizedStatus: NormalizedShipmentStatus;
  raw: unknown;
}

export interface TrackedShipmentSummary {
  awb: string;
  referenceNo: string | null;
  currentStatus: NormalizedShipmentStatus;
  providerStatus: string | null;
  providerStatusType: string | null;
  nslCode: string | null;
  lastLocation: string | null;
  instructions: string | null;
  lastScanAt: string | null;
  scans: TrackedScan[];
  raw: unknown;
}

/**
 * Official Delhivery Shipment Tracking API:
 *   GET /api/v1/packages/json/?waybill=<AWB1,AWB2,...>
 * Supports batching up to 50 AWBs per request.
 */
export async function trackDelhiveryShipments(params: {
  waybills?: string[];
  refIds?: string[];
}): Promise<TrackedShipmentSummary[]> {
  const wbns = (params.waybills || []).map((w) => w.trim()).filter(Boolean).slice(0, 50);
  const refs = (params.refIds || []).map((r) => r.trim()).filter(Boolean).slice(0, 50);
  if (wbns.length === 0 && refs.length === 0) return [];

  const { data } = await delhiveryRequest<{
    ShipmentData?: Array<{
      Shipment?: {
        AWB?: string;
        ReferenceNo?: string;
        Status?: {
          Status?: string;
          StatusType?: string;
          StatusLocation?: string;
          StatusDateTime?: string;
          Instructions?: string;
          StatusCode?: string;
        };
        Scans?: Array<{
          ScanDetail?: {
            Scan?: string;
            ScanType?: string;
            ScanDateTime?: string;
            ScannedLocation?: string;
            Instructions?: string;
            StatusCode?: string;
          };
        }>;
      };
    }>;
  }>({
    method: "GET",
    path: "/api/v1/packages/json/",
    query: {
      ...(wbns.length > 0 ? { waybill: wbns.join(",") } : {}),
      ...(refs.length > 0 ? { ref_ids: refs.join(",") } : {}),
    },
    retryable: true,
  });

  return (data?.ShipmentData || []).map((entry) => {
    const s = entry?.Shipment || {};
    const st = s.Status || {};
    const scans: TrackedScan[] = (s.Scans || []).map((item) => {
      const d = item?.ScanDetail || {};
      const scanStatus = d.Scan || "";
      return {
        status: scanStatus,
        statusType: d.ScanType || null,
        nslCode: d.StatusCode || null,
        location: d.ScannedLocation || null,
        instructions: d.Instructions || null,
        occurredAt: d.ScanDateTime || new Date().toISOString(),
        normalizedStatus: normalizeDelhiveryStatus({
          status: scanStatus,
          statusType: d.ScanType,
          nslCode: d.StatusCode,
        }),
        raw: item,
      };
    });

    return {
      awb: s.AWB || "",
      referenceNo: s.ReferenceNo || null,
      currentStatus: normalizeDelhiveryStatus({
        status: st.Status,
        statusType: st.StatusType,
        nslCode: st.StatusCode,
      }),
      providerStatus: st.Status || null,
      providerStatusType: st.StatusType || null,
      nslCode: st.StatusCode || null,
      lastLocation: st.StatusLocation || null,
      instructions: st.Instructions || null,
      lastScanAt: st.StatusDateTime || null,
      scans,
      raw: entry,
    };
  });
}
