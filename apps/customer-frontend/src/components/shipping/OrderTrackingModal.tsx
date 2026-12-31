"use client";

import { useEffect, useState } from "react";
import { X, Truck, ExternalLink, CheckCircle2, Clock } from "lucide-react";
import { customerApi } from "@/lib/api";

type TrackingResponse = {
  orderNumber: string;
  orderStatus: string;
  hasShipment: boolean;
  courier?: string;
  awb?: string | null;
  status?: string;
  trackingUrl?: string | null;
  estimatedDeliveryDate?: string | null;
  timeline: Array<{
    status: string;
    location: string | null;
    occurredAt: string;
  }>;
};

const FRIENDLY_LABELS: Record<string, string> = {
  CREATED: "Order Confirmed",
  MANIFESTED: "Shipment Created",
  PICKUP_PENDING: "Ready for Pickup",
  PICKED_UP: "Picked Up",
  NOT_PICKED: "Pickup Rescheduling",
  IN_TRANSIT: "In Transit",
  AT_DESTINATION_HUB: "Reached Destination Hub",
  OUT_FOR_DELIVERY: "Out for Delivery",
  DELIVERY_ATTEMPTED: "Delivery Attempted",
  DELIVERED: "Delivered",
  RTO_INITIATED: "Return Initiated",
  RTO_IN_TRANSIT: "Return In Transit",
  RTO_DELIVERED: "Returned to Seller",
  CANCELLED: "Shipment Cancelled",
  EXCEPTION: "Update Pending",
};

export default function OrderTrackingModal({
  orderId,
  orderNumber,
  onClose,
}: {
  orderId: string;
  orderNumber: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<TrackingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    customerApi<TrackingResponse>(`/api/shipping/track/${orderId}`)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Tracking unavailable");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl border border-charcoal-100 shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-charcoal-100 pb-3">
          <div>
            <h3 className="font-bold text-lg text-charcoal-900 flex items-center gap-2">
              <Truck className="w-5 h-5 text-gold-600" /> Track Shipment
            </h3>
            <p className="text-xs text-charcoal-500 mt-0.5">Order {orderNumber}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tracking modal"
            className="p-1.5 rounded-lg border border-charcoal-200 text-charcoal-600 hover:bg-charcoal-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading && <p className="text-sm text-charcoal-500 py-4 text-center">Loading tracking updates…</p>}
        {error && <p className="text-sm text-red-600 py-2">{error}</p>}

        {data && !loading && (
          <div className="space-y-4">
            {data.hasShipment ? (
              <div className="rounded-xl bg-cream-50 border border-charcoal-100 p-3.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-charcoal-800">
                    Courier: {data.courier || "Delhivery"}
                  </span>
                  <span className="font-medium px-2 py-0.5 rounded-full bg-gold-100 text-gold-800">
                    {FRIENDLY_LABELS[data.status || ""] || data.status}
                  </span>
                </div>
                {data.awb && <p className="font-mono text-charcoal-700">AWB: {data.awb}</p>}
                {data.estimatedDeliveryDate && (
                  <p className="text-charcoal-600">Estimated delivery: {data.estimatedDeliveryDate}</p>
                )}
                {data.trackingUrl && (
                  <a
                    href={data.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-gold-700 font-semibold pt-1 hover:underline"
                  >
                    Open courier tracking <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-cream-50 border border-charcoal-100 p-4 text-xs text-charcoal-600 flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-gold-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-charcoal-800">Preparing for dispatch</p>
                  <p className="mt-0.5">
                    Current order status: <span className="capitalize font-medium">{data.orderStatus}</span>. Tracking details will appear once your parcel is handed to the courier.
                  </p>
                </div>
              </div>
            )}

            {data.timeline.length > 0 && (
              <ol className="space-y-3 border-l-2 border-gold-200 pl-4 ml-2">
                {data.timeline.map((step, i) => (
                  <li key={`${step.status}-${step.occurredAt}-${i}`} className="relative text-xs">
                    <span className="absolute -left-[23px] top-0.5 bg-white text-gold-600 rounded-full">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </span>
                    <p className="font-semibold text-charcoal-800">
                      {FRIENDLY_LABELS[step.status] || step.status}
                    </p>
                    {step.location && <p className="text-charcoal-600">{step.location}</p>}
                    <p className="text-charcoal-400">
                      {new Date(step.occurredAt).toLocaleString("en-IN")}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
