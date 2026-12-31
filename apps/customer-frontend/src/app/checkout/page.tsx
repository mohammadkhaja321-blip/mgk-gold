"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  Truck,
  Lock,
  CreditCard,
  Banknote,
  CheckCircle2,
  Loader2,
  Clock,
  TicketPercent,
  X,
  Tag,
  MapPin,
} from "lucide-react";
import { formatPrice } from "@/lib/utils";
import { CustomerApiError, clearSession, customerApi, getToken, setToken } from "@/lib/api";
import { clearCartCache, seedCartCache } from "@/lib/commerce-client";
import { getPartnerSessionId } from "@/components/PartnerTracker";
import { openRazorpayCheckout, type RazorpayPaymentResult } from "@/lib/razorpay";
import {
  detectDeliveryAddress,
  reverseGeocodeCoords,
  stageLabel,
  verifyIndianPincode,
  type DetectedAddressResult,
  type LocationStage,
  type NearbyPlaceOption,
  type PincodeCheckResult,
} from "@/lib/location";
import LocationPickerMap from "@/components/checkout/LocationPickerMap";
import VoiceSearchButton from "@/components/shop/VoiceSearchButton";
import type {
  Address,
  AvailableCouponItem,
  CartItem,
  CouponPricingBreakdown,
  Order,
} from "@/types";

type PaymentPromotion = {
  enabled: boolean;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  display_text: string;
};

export default function CheckoutPage() {
  const [paymentMethod, setPaymentMethod] = useState<"razorpay" | "cod">("cod");
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [addressId, setAddressId] = useState("");
  const [deliveryCheck, setDeliveryCheck] = useState<{
    pincode: string;
    serviceable: boolean;
    prepaid: boolean;
    cod: boolean;
    reason: string | null;
    estimatedDays: number | null;
    expectedDeliveryDate: string | null;
    source: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [order, setOrder] = useState<Order | null>(null);
  const [pendingOrder, setPendingOrder] = useState<Order | null>(null);
  const [promotion, setPromotion] = useState<PaymentPromotion | null>(null);
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    name: string;
    description: string | null;
    pricing: CouponPricingBreakdown;
  } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState("");
  const [availableCouponsOpen, setAvailableCouponsOpen] = useState(false);
  const [availableCoupons, setAvailableCoupons] = useState<AvailableCouponItem[]>([]);
  const [availableLoading, setAvailableLoading] = useState(false);
  const [stockIssue, setStockIssue] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationStage, setLocationStage] = useState<LocationStage>("idle");
  const [locationMessage, setLocationMessage] = useState("");
  const [locationError, setLocationError] = useState("");
  const [detectedLocationMeta, setDetectedLocationMeta] = useState<{
    formatted_address: string;
    provider?: string;
    provider_note?: string;
    approximate?: boolean;
    accuracyMeters?: number;
    coordinates?: { lat: number; lng: number };
    district?: string;
    landmark?: string;
    country?: string;
    country_code?: string;
    pincode_options?: string[];
    nearby_places?: NearbyPlaceOption[];
    warnings: string[];
  } | null>(null);
  const [pincodeCheck, setPincodeCheck] = useState<PincodeCheckResult | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const idempotencyKeyRef = useRef<string | null>(null);
  const [newAddress, setNewAddress] = useState({
    full_name: "",
    phone: "",
    address_line1: "",
    address_line2: "",
    city: "",
    state: "",
    pincode: "",
  });

  useEffect(() => {
    async function load() {
      if (!getToken()) {
        window.location.href = "/login?next=/checkout";
        return;
      }
      try {
        const [cart, addr] = await Promise.all([
          customerApi<{ data: CartItem[] }>("/api/cart"),
          customerApi<{ data: Address[] }>("/api/addresses"),
        ]);
        const promotionSettings = await customerApi<PaymentPromotion>(
          "/api/payment-settings/razorpay"
        ).catch(() => null);
        setCartItems(cart.data || []);
        seedCartCache(cart.data || []);
        setAddresses(addr.data || []);
        const def = (addr.data || []).find((a) => a.is_default) || addr.data?.[0];
        if (def) setAddressId(def.id);
        setPromotion(promotionSettings);
      } catch (err) {
        if (err instanceof CustomerApiError && err.status === 401) {
          try {
            await clearSession();
          } catch {
            setToken(null);
          }
          window.location.replace("/login?next=/checkout");
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load checkout");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  // Tick every second while a Razorpay reservation countdown is active
  useEffect(() => {
    if (!pendingOrder?.payment_expires_at) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pendingOrder?.payment_expires_at]);

  const expiresAtMs = pendingOrder?.payment_expires_at
    ? Date.parse(pendingOrder.payment_expires_at)
    : null;
  const remainingSec =
    expiresAtMs !== null ? Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000)) : null;
  const reservationExpired = remainingSec !== null && remainingSec <= 0;
  const countdownLabel =
    remainingSec !== null
      ? `${String(Math.floor(remainingSec / 60)).padStart(2, "0")}:${String(remainingSec % 60).padStart(2, "0")}`
      : null;

  const selectedAddressPincode = addresses.find((a) => a.id === addressId)?.pincode || "";

  useEffect(() => {
    if (!/^[0-9]{6}$/.test(selectedAddressPincode)) {
      setDeliveryCheck(null);
      return;
    }
    let cancelled = false;
    Promise.all([
      customerApi<{
        pincode: string;
        serviceable: boolean;
        prepaid: boolean;
        cod: boolean;
        reason: string | null;
        source: string;
      }>(`/api/shipping/serviceability?pincode=${selectedAddressPincode}`),
      customerApi<{
        available: boolean;
        estimatedDays: number | null;
        expectedDeliveryDate: string | null;
      }>(`/api/shipping/tat?destinationPincode=${selectedAddressPincode}`).catch(() => ({
        available: false,
        estimatedDays: null,
        expectedDeliveryDate: null,
      })),
    ])
      .then(([svc, tat]) => {
        if (cancelled) return;
        setDeliveryCheck({
          pincode: svc.pincode,
          serviceable: svc.serviceable,
          prepaid: svc.prepaid,
          cod: svc.cod,
          reason: svc.reason,
          source: svc.source,
          estimatedDays: tat.available ? tat.estimatedDays : null,
          expectedDeliveryDate: tat.available ? tat.expectedDeliveryDate : null,
        });
        if (svc.source !== "fallback" && svc.source !== "unconfigured" && !svc.cod && paymentMethod === "cod") {
          setPaymentMethod("razorpay");
        }
      })
      .catch(() => {
        if (!cancelled) setDeliveryCheck(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAddressPincode]);

  const codBlockedByCourier = Boolean(
    deliveryCheck &&
      deliveryCheck.source !== "fallback" &&
      deliveryCheck.source !== "unconfigured" &&
      !deliveryCheck.cod
  );

  function getOrCreateIdempotencyKey(): string {
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `chk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    }
    return idempotencyKeyRef.current;
  }

  const subtotal = cartItems.reduce(
    (sum, item) => sum + Number(item.product?.price || 0) * item.quantity,
    0
  );
  const baseShippingFee = subtotal >= 999 || subtotal === 0 ? 0 : 99;
  const fallbackRazorpayDiscount =
    paymentMethod === "razorpay" && promotion?.enabled
      ? Math.min(
          subtotal,
          promotion.discount_type === "percentage"
            ? (subtotal * Number(promotion.discount_value)) / 100
            : Number(promotion.discount_value)
        )
      : 0;
  const shippingFee = appliedCoupon ? appliedCoupon.pricing.shipping_fee : baseShippingFee;
  const couponDiscount = appliedCoupon ? appliedCoupon.pricing.coupon_discount : 0;
  const shippingDiscount = appliedCoupon ? appliedCoupon.pricing.shipping_discount : 0;
  const razorpayDiscount = appliedCoupon
    ? appliedCoupon.pricing.payment_offer_discount
    : fallbackRazorpayDiscount;
  const rawTotal = subtotal - couponDiscount - razorpayDiscount + shippingFee;
  const grandTotal = appliedCoupon
    ? appliedCoupon.pricing.net_payable
    : paymentMethod === "cod"
      ? Math.round(rawTotal)
      : rawTotal;

  async function applyCouponCode(codeToApply: string, methodOverride?: "razorpay" | "cod") {
    const clean = codeToApply.trim().toUpperCase();
    if (!clean) {
      setCouponError("Enter a coupon code.");
      return;
    }
    setCouponBusy(true);
    setCouponError("");
    try {
      const res = await customerApi<{
        valid: boolean;
        code: string;
        coupon: { name: string; description: string | null };
        pricing: CouponPricingBreakdown;
      }>("/api/coupons/validate", {
        method: "POST",
        body: JSON.stringify({
          code: clean,
          paymentProvider: methodOverride || paymentMethod,
        }),
      });
      setAppliedCoupon({
        code: res.code,
        name: res.coupon.name || res.code,
        description: res.coupon.description,
        pricing: res.pricing,
      });
      setCouponInput(res.code);
      setAvailableCouponsOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Coupon could not be applied.";
      setCouponError(msg);
      if (methodOverride) {
        setAppliedCoupon(null);
      }
    } finally {
      setCouponBusy(false);
    }
  }

  function removeCoupon() {
    setAppliedCoupon(null);
    setCouponInput("");
    setCouponError("");
  }

  async function openAvailableCoupons() {
    setAvailableCouponsOpen(true);
    setAvailableLoading(true);
    try {
      const res = await customerApi<{ coupons: AvailableCouponItem[] }>(
        `/api/coupons/available?paymentProvider=${paymentMethod}`
      );
      setAvailableCoupons(res.coupons || []);
    } catch (err) {
      setCouponError(err instanceof Error ? err.message : "Could not load available coupons.");
    } finally {
      setAvailableLoading(false);
    }
  }

  function handlePaymentMethodChange(nextMethod: "razorpay" | "cod") {
    setPaymentMethod(nextMethod);
    if (appliedCoupon) {
      void applyCouponCode(appliedCoupon.code, nextMethod);
    }
  }

  function applyDetectedGeo(geo: DetectedAddressResult, preserveManualLine1 = false) {
    setAddressId("");
    setNewAddress((prev) => ({
      ...prev,
      // Do not clobber a manually entered house/flat/door number when re-geocoding
      address_line1:
        preserveManualLine1 && prev.address_line1.trim()
          ? prev.address_line1
          : geo.address_line1 || prev.address_line1,
      address_line2: geo.address_line2 || prev.address_line2,
      city: geo.city || prev.city,
      state: geo.state || prev.state,
      pincode: geo.pincode || prev.pincode,
    }));
    setDetectedLocationMeta({
      formatted_address: geo.formatted_address,
      provider: geo.provider,
      provider_note: geo.provider_note,
      approximate: geo.approximate,
      accuracyMeters: geo.accuracyMeters,
      coordinates: geo.coordinates,
      district: geo.district,
      landmark: geo.landmark,
      country: geo.country,
      country_code: geo.country_code,
      pincode_options: geo.pincode_options || [],
      nearby_places: geo.nearby_places || [],
      warnings: geo.warnings || [],
    });
    if (geo.pincode && /^\d{6}$/.test(geo.pincode)) {
      void verifyIndianPincode(geo.pincode).then((res) => setPincodeCheck(res));
    }
    setLocationMessage(
      geo.approximate
        ? "Approximate location detected. Drag the map pin onto your building and verify all fields below."
        : "Location detected successfully. Please verify your house/flat number and PIN code."
    );
  }

  async function handleFindLocation() {
    if (locating) return;
    setLocationError("");
    setLocationMessage("");
    setPincodeCheck(null);
    setLocating(true);
    setLocationStage("requesting_permission");
    try {
      const geo = await detectDeliveryAddress((stage) => setLocationStage(stage));
      applyDetectedGeo(geo, false);
    } catch (err) {
      setLocationStage("error");
      setLocationError(
        err instanceof Error
          ? err.message
          : "Could not detect your location. Please enter your address manually."
      );
    } finally {
      setLocating(false);
    }
  }

  async function handleConfirmMapPin(coords: { lat: number; lng: number }) {
    if (locating) return;
    setLocating(true);
    setLocationError("");
    setLocationStage("resolving_address");
    try {
      const geo = await reverseGeocodeCoords(coords.lat, coords.lng);
      applyDetectedGeo(
        {
          ...geo,
          coordinates: coords,
          approximate: false,
          accuracyMeters: undefined,
        },
        true
      );
    } catch (err) {
      setLocationError(
        err instanceof Error ? err.message : "Could not resolve address for the selected pin."
      );
    } finally {
      setLocating(false);
    }
  }

  async function ensureAddress(): Promise<string> {
    if (addressId) return addressId;
    const created = await customerApi<Address>("/api/addresses", {
      method: "POST",
      body: JSON.stringify({
        ...newAddress,
        address_line2: newAddress.address_line2 || null,
        is_default: true,
      }),
    });
    setAddressId(created.id);
    setAddresses((prev) => [...prev, created]);
    return created.id;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setStockIssue(false);
    setSubmitting(true);
    try {
      let placed = pendingOrder;
      if (placed && reservationExpired) {
        setPendingOrder(null);
        idempotencyKeyRef.current = null;
        placed = null;
        setError("Your previous reservation expired. Please review your cart and place a new order.");
        setSubmitting(false);
        return;
      }

      if (!placed) {
        const id = await ensureAddress();

        /* 1. Atomically reserve inventory and create the order on the backend */
        placed = await customerApi<Order>("/api/orders", {
          method: "POST",
          body: JSON.stringify({
            addressId: id,
            paymentProvider: paymentMethod,
            partnerSessionId: getPartnerSessionId(),
            idempotencyKey: getOrCreateIdempotencyKey(),
            couponCode: appliedCoupon?.code || null,
          }),
        });

        clearCartCache();

        /* 2a. COD — done immediately (reservation stays ACTIVE until fulfilled/cancelled) */
        if (paymentMethod === "cod") {
          idempotencyKeyRef.current = null;
          setOrder(placed);
          return;
        }

        /* Save pending Razorpay order so retries reuse the same reservation */
        setPendingOrder(placed);
        setNowMs(Date.now());
      }

      /* 2b. Razorpay — create Razorpay order, then open checkout modal */
      const rpOrder = await customerApi<{
        razorpay_order_id: string;
        amount: number;
        currency: string;
        key_id: string;
      }>("/api/payments/create-order", {
        method: "POST",
        body: JSON.stringify({ orderId: placed.id }),
      });

      /* 3. Open Razorpay checkout modal */
      const activeAddress =
        addresses.find((a) => a.id === (addressId || placed.shipping_address?.id)) ||
        placed.shipping_address;
      await openRazorpayCheckout({
        orderNumber: placed.order_number,
        razorpayOrderId: rpOrder.razorpay_order_id,
        amount: rpOrder.amount,
        keyId: rpOrder.key_id,
        customerName: activeAddress?.full_name || newAddress.full_name || undefined,
        customerPhone: activeAddress?.phone || newAddress.phone || undefined,
        onSuccess: async (result: RazorpayPaymentResult) => {
          try {
            /* 4. Verify payment signature + confirm reservation on backend */
            const verified = await customerApi<{ success: boolean; order: Order }>(
              "/api/payments/verify",
              {
                method: "POST",
                body: JSON.stringify({
                  razorpay_order_id: result.razorpay_order_id,
                  razorpay_payment_id: result.razorpay_payment_id,
                  razorpay_signature: result.razorpay_signature,
                  orderId: placed.id,
                }),
              }
            );
            setPendingOrder(null);
            idempotencyKeyRef.current = null;
            setOrder({ ...placed, ...verified.order, payment_status: "paid" });
          } catch (verifyErr) {
            console.error("[Checkout] Verify failed", verifyErr);
            setError(
              verifyErr instanceof Error
                ? verifyErr.message
                : "Payment verification failed. Contact support if amount was deducted."
            );
          } finally {
            setSubmitting(false);
          }
        },
        onDismiss: () => {
          setError(
            "Payment was cancelled. Your stock is temporarily reserved until the timer expires — click Pay Now to retry, or manage it from My Orders."
          );
          setSubmitting(false);
        },
        onError: async (err) => {
          console.error("[Checkout] Razorpay payment failed", err);
          const desc = err.description || err.reason || "Unknown error";
          await customerApi("/api/payments/failed", {
            method: "POST",
            body: JSON.stringify({ orderId: placed.id, reason: desc }),
          }).catch(() => null);
          setPendingOrder(null);
          idempotencyKeyRef.current = null;
          setError(`Payment failed: ${desc}. Reserved stock has been released.`);
          setSubmitting(false);
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Checkout failed";
      if (/insufficient stock|no longer available|only \d+ available/i.test(msg)) {
        setStockIssue(true);
      }
      setError(msg);
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="mgk-container py-20 text-center text-charcoal-500">
        <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
        Preparing checkout…
      </div>
    );
  }

  if (order) {
    return (
      <div className="py-20 bg-charcoal-50 min-h-screen flex items-center justify-center">
        <div className="mgk-container max-w-lg text-center">
          <div className="bg-white rounded-3xl p-10 border border-charcoal-100 shadow-xl space-y-6">
            <div className="w-20 h-20 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-10 h-10" />
            </div>
            <div>
              <span className="text-xs uppercase tracking-widest text-gold-600 font-bold block mb-1">
                Order Confirmed
              </span>
              <h1
                className="text-3xl font-bold text-charcoal-900 mb-2"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Thank you!
              </h1>
              <p className="text-sm text-charcoal-500">
                Order ID:{" "}
                <span className="font-semibold text-charcoal-800">{order.order_number}</span>
              </p>
            </div>
            <div className="bg-cream-50 rounded-2xl p-4 text-left text-xs text-charcoal-600 space-y-2 border border-cream-200">
              <div className="flex justify-between">
                <span>Payment</span>
                <span className="font-semibold uppercase">{order.payment_provider || paymentMethod}</span>
              </div>
              <div className="flex justify-between">
                <span>Status</span>
                <span className={`font-semibold uppercase ${order.payment_status === "paid" ? "text-emerald-600" : "text-amber-600"}`}>
                  {order.payment_status === "paid" ? "Paid ✓" : "Pending"}
                </span>
              </div>
              {order.coupon_code && (
                <div className="flex justify-between text-emerald-700">
                  <span>Coupon ({order.coupon_code})</span>
                  <span className="font-semibold">
                    -{formatPrice(((order.coupon_discount_paise || 0) + (order.shipping_discount_paise || 0)) / 100)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Total</span>
                <span className="font-bold text-gold-700">{formatPrice(Number(order.total))}</span>
              </div>
            </div>
            <div className="pt-2 flex flex-col gap-3">
              <Link href="/account" className="mgk-btn mgk-btn-primary w-full">
                View orders
              </Link>
              <Link href="/shop" className="mgk-btn mgk-btn-secondary w-full">
                Continue shopping
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (cartItems.length === 0) {
    return (
      <div className="mgk-container py-20 text-center">
        <h1 className="text-2xl font-bold mb-2">Your cart is empty</h1>
        <Link href="/shop" className="mgk-btn mgk-btn-primary mt-4">
          Shop now
        </Link>
      </div>
    );
  }

  return (
    <div className="py-12 bg-charcoal-50 min-h-screen">
      <div className="mgk-container">
        <div className="mb-8">
          <h1
            className="text-3xl font-bold text-charcoal-900 flex items-center gap-3"
            style={{ fontFamily: "var(--font-display)" }}
          >
            <Lock className="w-6 h-6 text-gold-600" />
            Secure Checkout
          </h1>
        </div>

        {pendingOrder && (
          <div
            className={`mb-4 text-sm border rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 ${
              reservationExpired
                ? "text-burgundy-700 bg-burgundy-50 border-burgundy-200"
                : "text-amber-800 bg-amber-50 border-amber-200"
            }`}
          >
            <span className="flex items-center gap-2">
              <Clock className="w-4 h-4 flex-shrink-0" />
              {reservationExpired ? (
                <>
                  Reservation expired for <strong>{pendingOrder.order_number}</strong>. Reserved stock has been released.
                </>
              ) : (
                <>
                  Order <strong>{pendingOrder.order_number}</strong> stock is reserved for{" "}
                  <strong className="font-mono">{countdownLabel || "10:00"}</strong> while awaiting Razorpay payment.
                </>
              )}
            </span>
            <Link href={reservationExpired ? "/cart" : "/account"} className="font-semibold underline">
              {reservationExpired ? "Return to Cart" : "View in My Orders"}
            </Link>
          </div>
        )}

        {error && (
          <div className="mb-4 text-sm text-burgundy-600 bg-burgundy-50 border border-burgundy-100 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            {stockIssue && (
              <Link href="/cart" className="font-semibold underline text-burgundy-800">
                Review &amp; remove item in Cart
              </Link>
            )}
          </div>
        )}

        <form onSubmit={onSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 space-y-8">
            <div className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2
                  className="text-lg font-bold text-charcoal-900 flex items-center gap-2"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  <Truck className="w-5 h-5 text-gold-600" />
                  Shipping Address
                </h2>
                <button
                  type="button"
                  onClick={handleFindLocation}
                  disabled={locating}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-gold-400 bg-gold-50 px-3.5 py-2 text-xs font-semibold text-gold-900 transition hover:bg-gold-100 disabled:opacity-60"
                >
                  {locating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      {stageLabel(locationStage)}
                    </>
                  ) : (
                    <>
                      <MapPin className="w-3.5 h-3.5 text-gold-700" />
                      Find Location
                    </>
                  )}
                </button>
              </div>

              {locationError && (
                <div className="rounded-xl border border-burgundy-200 bg-burgundy-50 px-3.5 py-2.5 text-xs text-burgundy-700">
                  {locationError}
                </div>
              )}

              {locationMessage && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1.5 ${
                    detectedLocationMeta?.approximate
                      ? "border-amber-200 bg-amber-50 text-amber-900"
                      : "border-emerald-200 bg-emerald-50 text-emerald-800"
                  }`}
                >
                  <div className="font-semibold flex flex-wrap items-center justify-between gap-2">
                    <span>{locationMessage}</span>
                    {detectedLocationMeta?.accuracyMeters ? (
                      <span className="text-[10px] font-mono opacity-80">
                        Accuracy: ~{detectedLocationMeta.accuracyMeters}m
                      </span>
                    ) : null}
                  </div>
                  {detectedLocationMeta?.formatted_address && (
                    <p className="text-[11px] opacity-90">
                      Detected ({detectedLocationMeta.approximate ? "approximate" : "verify details"}):{" "}
                      {detectedLocationMeta.formatted_address}
                    </p>
                  )}
                  {(detectedLocationMeta?.district || detectedLocationMeta?.landmark || detectedLocationMeta?.country) && (
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] opacity-90">
                      {detectedLocationMeta.landmark && <span>Landmark: {detectedLocationMeta.landmark}</span>}
                      {detectedLocationMeta.district && <span>District: {detectedLocationMeta.district}</span>}
                      {detectedLocationMeta.country && <span>Country: {detectedLocationMeta.country}</span>}
                    </div>
                  )}
                  {detectedLocationMeta?.warnings?.map((w) => (
                    <p key={w} className="text-[11px] font-medium text-amber-900">
                      ⚠ {w}
                    </p>
                  ))}
                  {detectedLocationMeta?.provider_note && (
                    <p className="text-[10px] opacity-75">
                      Note: {detectedLocationMeta.provider_note}
                    </p>
                  )}

                  {/* Alternate PIN code confirmation chips */}
                  {detectedLocationMeta?.pincode_options && detectedLocationMeta.pincode_options.length > 1 && (
                    <div className="pt-1 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold">Select PIN:</span>
                      {detectedLocationMeta.pincode_options.map((pin) => (
                        <button
                          key={pin}
                          type="button"
                          onClick={() => {
                            setNewAddress((prev) => ({ ...prev, pincode: pin }));
                            void verifyIndianPincode(pin).then((res) => setPincodeCheck(res));
                          }}
                          className={`font-mono text-[11px] px-2 py-0.5 rounded-full border ${
                            newAddress.pincode === pin
                              ? "bg-gold-600 text-white border-gold-700"
                              : "bg-white text-charcoal-800 border-charcoal-300"
                          }`}
                        >
                          {pin}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Optional nearby buildings / landmarks (never auto-selected as home) */}
                  {detectedLocationMeta?.nearby_places && detectedLocationMeta.nearby_places.length > 0 && (
                    <div className="pt-1 space-y-1">
                      <span className="text-[11px] font-semibold block">Nearby landmarks (tap to add to Address line 2):</span>
                      <div className="flex flex-wrap gap-1.5">
                        {detectedLocationMeta.nearby_places.map((pl) => (
                          <button
                            key={pl.name}
                            type="button"
                            onClick={() =>
                              setNewAddress((prev) => ({
                                ...prev,
                                address_line2: prev.address_line2.includes(pl.name)
                                  ? prev.address_line2
                                  : [prev.address_line2, `Near ${pl.name}`].filter(Boolean).join(", "),
                              }))
                            }
                            className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-charcoal-200 text-charcoal-800 hover:border-gold-500"
                          >
                            + {pl.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Interactive Draggable Street-Level Map Confirmation */}
              {detectedLocationMeta?.coordinates && (
                <LocationPickerMap
                  key={`${detectedLocationMeta.coordinates.lat.toFixed(5)}-${detectedLocationMeta.coordinates.lng.toFixed(5)}`}
                  lat={detectedLocationMeta.coordinates.lat}
                  lng={detectedLocationMeta.coordinates.lng}
                  accuracyMeters={detectedLocationMeta.accuracyMeters}
                  busy={locating}
                  onConfirmPin={handleConfirmMapPin}
                  onRetryGps={handleFindLocation}
                />
              )}

              {addresses.length > 0 && (
                <div className="space-y-2">
                  {addresses.map((a) => (
                    <label
                      key={a.id}
                      className={`flex gap-3 p-3 rounded-xl border cursor-pointer ${
                        addressId === a.id ? "border-gold-400 bg-gold-50" : "border-charcoal-100"
                      }`}
                    >
                      <input
                        type="radio"
                        name="address"
                        checked={addressId === a.id}
                        onChange={() => setAddressId(a.id)}
                      />
                      <span className="text-sm">
                        <strong>{a.full_name}</strong> — {a.address_line1}, {a.city}, {a.state}{" "}
                        {a.pincode}
                      </span>
                    </label>
                  ))}
                  <button
                    type="button"
                    className="text-sm text-gold-700 font-semibold"
                    onClick={() => setAddressId("")}
                  >
                    + Add a new address
                  </button>
                </div>
              )}

              {!addressId && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(
                    [
                      ["full_name", "Full Name"],
                      ["phone", "Phone"],
                      ["address_line1", "Address line 1"],
                      ["address_line2", "Address line 2"],
                      ["city", "City"],
                      ["state", "State"],
                      ["pincode", "Pincode"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} className={key.startsWith("address") ? "md:col-span-2" : ""}>
                      <div className="flex items-center justify-between">
                        <label className="mgk-label">{label}</label>
                        {(key === "full_name" || key === "address_line1") && (
                          <div className="relative">
                            <VoiceSearchButton
                              label={`Dictate ${label}`}
                              onTranscript={(transcript) =>
                                setNewAddress((prev) => ({
                                  ...prev,
                                  [key]:
                                    key === "address_line1" && prev.address_line1.trim()
                                      ? `${prev.address_line1.trim()}, ${transcript}`
                                      : transcript,
                                }))
                              }
                            />
                          </div>
                        )}
                      </div>
                      <input
                        className="mgk-input"
                        required={key !== "address_line2"}
                        maxLength={key === "pincode" ? 6 : undefined}
                        inputMode={key === "pincode" || key === "phone" ? "numeric" : undefined}
                        pattern={key === "pincode" ? "\\d{6}" : undefined}
                        title={key === "pincode" ? "Enter a valid 6-digit Indian PIN code" : undefined}
                        value={newAddress[key]}
                        onChange={(e) => {
                          const val =
                            key === "pincode"
                              ? e.target.value.replace(/\D/g, "").slice(0, 6)
                              : e.target.value;
                          setNewAddress({ ...newAddress, [key]: val });
                          if (key === "pincode") {
                            if (val.length === 6) {
                              void verifyIndianPincode(val).then((res) => setPincodeCheck(res));
                            } else {
                              setPincodeCheck(null);
                            }
                          }
                        }}
                      />
                      {key === "pincode" && pincodeCheck && newAddress.pincode === pincodeCheck.pincode && (
                        <p
                          className={`mt-1 text-[11px] ${
                            pincodeCheck.valid ? "text-emerald-700" : "text-burgundy-600"
                          }`}
                        >
                          {pincodeCheck.valid
                            ? `✓ India Post: ${pincodeCheck.post_offices.slice(0, 3).join(", ")}${pincodeCheck.district ? ` · ${pincodeCheck.district}` : ""}`
                            : "PIN code not found in India Post directory — please verify."}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-4">
              <h2
                className="text-lg font-bold text-charcoal-900"
                style={{ fontFamily: "var(--font-heading)" }}
              >
                Payment
              </h2>
              <label
                className={`flex items-center gap-3 p-4 rounded-xl border cursor-pointer ${
                  paymentMethod === "razorpay" ? "border-gold-400 bg-gold-50" : "border-charcoal-100"
                }`}
              >
                <input
                  type="radio"
                  checked={paymentMethod === "razorpay"}
                  onChange={() => handlePaymentMethodChange("razorpay")}
                />
                <CreditCard className="w-5 h-5 text-gold-600" />
                <div className="flex-1">
                  <span className="text-sm font-medium">Razorpay (UPI, Card, Netbanking)</span>
                  {promotion?.enabled && (
                    <p className="text-xs text-emerald-600 font-medium mt-0.5">
                      {promotion.display_text || "Pay online & get instant discount!"}
                    </p>
                  )}
                </div>
              </label>
              <label
                className={`flex items-center gap-3 p-4 rounded-xl border ${
                  pendingOrder || codBlockedByCourier ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                } ${
                  paymentMethod === "cod" ? "border-gold-400 bg-gold-50" : "border-charcoal-100"
                }`}
              >
                <input
                  type="radio"
                  disabled={Boolean(pendingOrder) || codBlockedByCourier}
                  checked={paymentMethod === "cod"}
                  onChange={() => handlePaymentMethodChange("cod")}
                />
                <Banknote className="w-5 h-5 text-gold-600" />
                <div className="flex-1">
                  <span className="text-sm font-medium">Cash on Delivery</span>
                  {codBlockedByCourier && (
                    <p className="text-xs text-red-600 mt-0.5">
                      {deliveryCheck?.reason || "COD is not serviceable for this PIN code."}
                    </p>
                  )}
                </div>
              </label>
              {deliveryCheck && deliveryCheck.estimatedDays && deliveryCheck.serviceable && (
                <p className="text-xs text-emerald-700 font-medium px-1">
                  Estimated delivery to {deliveryCheck.pincode}: {deliveryCheck.estimatedDays} day(s)
                  {deliveryCheck.expectedDeliveryDate ? ` (by ${deliveryCheck.expectedDeliveryDate})` : ""}
                </p>
              )}
              {deliveryCheck && deliveryCheck.source !== "fallback" && deliveryCheck.source !== "unconfigured" && !deliveryCheck.serviceable && (
                <p className="text-xs text-red-600 font-medium px-1">
                  {deliveryCheck.reason || "Delivery is currently unavailable for this PIN code."}
                </p>
              )}
            </div>
          </div>

          <aside className="lg:col-span-5">
            <div className="bg-white rounded-2xl border border-charcoal-100 p-6 sticky top-24 space-y-4">
              <h2 className="font-semibold text-lg">Order summary</h2>
              <ul className="space-y-2 text-sm max-h-48 overflow-auto">
                {cartItems.map((item) => (
                  <li key={item.id} className="flex justify-between gap-2">
                    <span className="text-charcoal-600 line-clamp-1">
                      {item.product?.name} × {item.quantity}
                    </span>
                    <span>
                      {formatPrice(Number(item.product?.price || 0) * item.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
              {/* Coupons & Offers Section */}
              <div className="border-t border-charcoal-100 pt-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-charcoal-600 flex items-center gap-1.5">
                    <TicketPercent className="w-4 h-4 text-gold-600" />
                    Coupons &amp; Offers
                  </span>
                  {!pendingOrder && (
                    <button
                      type="button"
                      onClick={openAvailableCoupons}
                      className="text-xs font-semibold text-gold-700 hover:underline"
                    >
                      Available coupons
                    </button>
                  )}
                </div>

                {appliedCoupon ? (
                  <div className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                        <Tag className="w-3.5 h-3.5" />
                        <span className="font-mono">{appliedCoupon.code}</span>
                        <span>applied</span>
                      </div>
                      <p className="text-[11px] text-emerald-700 truncate">
                        You save {formatPrice(couponDiscount + shippingDiscount)} on this order
                      </p>
                    </div>
                    {!pendingOrder && (
                      <button
                        type="button"
                        onClick={removeCoupon}
                        className="text-xs font-semibold text-burgundy-600 hover:underline flex-shrink-0"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      className="mgk-input py-2 text-xs uppercase font-mono flex-1"
                      placeholder="Enter coupon code"
                      disabled={Boolean(pendingOrder) || couponBusy}
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void applyCouponCode(couponInput);
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={Boolean(pendingOrder) || couponBusy || !couponInput.trim()}
                      onClick={() => applyCouponCode(couponInput)}
                      className="mgk-btn mgk-btn-secondary py-2 px-4 text-xs disabled:opacity-50"
                    >
                      {couponBusy ? "Checking…" : "Apply"}
                    </button>
                  </div>
                )}

                {couponError && (
                  <p className="text-xs text-burgundy-600 bg-burgundy-50 border border-burgundy-100 rounded-lg px-2.5 py-1.5">
                    {couponError}
                  </p>
                )}
              </div>

              <div className="space-y-2 text-sm border-t border-charcoal-100 pt-3">
                <div className="flex justify-between">
                  <span className="text-charcoal-500">Subtotal</span>
                  <span>{formatPrice(subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-charcoal-500">Shipping</span>
                  <span>
                    {shippingDiscount > 0 ? (
                      <span className="text-emerald-700 font-medium">
                        {shippingFee === 0 ? "Free (Coupon)" : formatPrice(shippingFee)}
                      </span>
                    ) : shippingFee === 0 ? (
                      "Free"
                    ) : (
                      formatPrice(shippingFee)
                    )}
                  </span>
                </div>
                {couponDiscount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Coupon ({appliedCoupon?.code})</span>
                    <span>-{formatPrice(couponDiscount)}</span>
                  </div>
                )}
                {razorpayDiscount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Razorpay discount</span>
                    <span>-{formatPrice(razorpayDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-base">
                  <span>Total</span>
                  <span>{formatPrice(grandTotal)}</span>
                </div>
              </div>
              <button
                type="submit"
                className="mgk-btn mgk-btn-primary w-full disabled:opacity-50"
                disabled={submitting}
              >
                {submitting ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {paymentMethod === "razorpay" ? "Processing payment…" : "Placing order…"}
                  </span>
                ) : paymentMethod === "razorpay" ? (
                  "Pay Now via Razorpay"
                ) : (
                  "Place order"
                )}
              </button>
              <p className="text-xs text-charcoal-400 flex items-center gap-1 justify-center">
                <ShieldCheck className="w-3.5 h-3.5" /> Secure checkout
              </p>
              <p className="text-center text-xs leading-5 text-charcoal-500">
                Learn how we use your account, order, and delivery information in our{" "}
                <Link
                  href="/privacy-policy"
                  className="text-burgundy-600 underline underline-offset-4"
                >
                  Privacy Policy
                </Link>
                .
              </p>
            </div>
          </aside>
        </form>

        {/* Available Coupons Modal */}
        {availableCouponsOpen && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4">
            <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[85vh] flex flex-col shadow-2xl">
              <div className="flex items-center justify-between px-5 py-4 border-b border-charcoal-100">
                <h3 className="font-bold text-base flex items-center gap-2">
                  <TicketPercent className="w-5 h-5 text-gold-600" />
                  Available Coupons
                </h3>
                <button
                  type="button"
                  onClick={() => setAvailableCouponsOpen(false)}
                  className="p-1.5 rounded-full hover:bg-charcoal-100"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 overflow-y-auto space-y-3">
                {availableLoading ? (
                  <div className="py-10 text-center text-sm text-charcoal-500">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                    Checking eligible offers…
                  </div>
                ) : availableCoupons.length === 0 ? (
                  <p className="py-8 text-center text-sm text-charcoal-500">
                    No active coupons available right now. Check back soon!
                  </p>
                ) : (
                  availableCoupons.map((c) => (
                    <div
                      key={`${c.id}-${c.code}`}
                      className={`rounded-2xl border p-4 space-y-2 ${
                        c.qualifies
                          ? "border-gold-300 bg-cream-50/60"
                          : "border-charcoal-100 bg-charcoal-50/50 opacity-80"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-white border border-dashed border-gold-500 text-gold-800">
                              {c.code}
                            </span>
                            {c.assigned && (
                              <span className="text-[10px] uppercase tracking-wider font-bold text-burgundy-700 bg-burgundy-50 px-2 py-0.5 rounded-full">
                                For You
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-sm text-charcoal-900 mt-1.5">
                            {c.name}
                          </div>
                          <div className="text-xs text-charcoal-600 mt-0.5">
                            {c.discount_type === "free_shipping"
                              ? "Free Shipping on this order"
                              : c.discount_type === "fixed"
                                ? `Flat ₹${c.discount_value.toLocaleString("en-IN")} off`
                                : `${c.discount_value}% off${
                                    c.max_discount_paise
                                      ? ` up to ${formatPrice(c.max_discount_paise / 100)}`
                                      : ""
                                  }`}
                            {c.min_order_paise ? ` · Min order ${formatPrice(c.min_order_paise / 100)}` : ""}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!c.qualifies || couponBusy}
                          onClick={() => applyCouponCode(c.code)}
                          className="mgk-btn mgk-btn-primary py-1.5 px-3 text-xs disabled:opacity-40 flex-shrink-0"
                        >
                          Apply
                        </button>
                      </div>
                      {c.description && <p className="text-xs text-charcoal-500">{c.description}</p>}
                      {!c.qualifies && c.disqualify_reason && (
                        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                          {c.disqualify_reason}
                        </p>
                      )}
                      {c.qualifies && c.preview_discount_paise > 0 && (
                        <p className="text-xs font-semibold text-emerald-700">
                          Save {formatPrice(c.preview_discount_paise / 100)} with this code
                        </p>
                      )}
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-charcoal-400">
                        {c.expires_at && (
                          <span>Expires {new Date(c.expires_at).toLocaleDateString("en-IN")}</span>
                        )}
                        {c.terms_text && <span>{c.terms_text}</span>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
