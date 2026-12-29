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
} from "lucide-react";
import { formatPrice } from "@/lib/utils";
import { CustomerApiError, clearSession, customerApi, getToken, setToken } from "@/lib/api";
import { notifyCartChanged } from "@/lib/commerce-client";
import { getPartnerSessionId } from "@/components/PartnerTracker";
import { openRazorpayCheckout, type RazorpayPaymentResult } from "@/lib/razorpay";
import type { Address, CartItem, Order } from "@/types";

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
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [order, setOrder] = useState<Order | null>(null);
  const [pendingOrder, setPendingOrder] = useState<Order | null>(null);
  const [promotion, setPromotion] = useState<PaymentPromotion | null>(null);
  const [stockIssue, setStockIssue] = useState(false);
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
  const shippingFee = subtotal >= 999 || subtotal === 0 ? 0 : 99;
  const razorpayDiscount =
    paymentMethod === "razorpay" && promotion?.enabled
      ? Math.min(
          subtotal,
          promotion.discount_type === "percentage"
            ? (subtotal * Number(promotion.discount_value)) / 100
            : Number(promotion.discount_value)
        )
      : 0;
  const rawTotal = subtotal - razorpayDiscount + shippingFee;
  const grandTotal = paymentMethod === "cod" ? Math.round(rawTotal) : rawTotal;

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
          }),
        });

        notifyCartChanged();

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
              <h2
                className="text-lg font-bold text-charcoal-900 flex items-center gap-2"
                style={{ fontFamily: "var(--font-heading)" }}
              >
                <Truck className="w-5 h-5 text-gold-600" />
                Shipping Address
              </h2>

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
                      <label className="mgk-label">{label}</label>
                      <input
                        className="mgk-input"
                        required={key !== "address_line2"}
                        value={newAddress[key]}
                        onChange={(e) =>
                          setNewAddress({ ...newAddress, [key]: e.target.value })
                        }
                      />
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
                  onChange={() => setPaymentMethod("razorpay")}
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
                  pendingOrder ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                } ${
                  paymentMethod === "cod" ? "border-gold-400 bg-gold-50" : "border-charcoal-100"
                }`}
              >
                <input
                  type="radio"
                  disabled={Boolean(pendingOrder)}
                  checked={paymentMethod === "cod"}
                  onChange={() => setPaymentMethod("cod")}
                />
                <Banknote className="w-5 h-5 text-gold-600" />
                <span className="text-sm font-medium">Cash on Delivery</span>
              </label>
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
              <div className="space-y-2 text-sm border-t border-charcoal-100 pt-3">
                <div className="flex justify-between">
                  <span className="text-charcoal-500">Subtotal</span>
                  <span>{formatPrice(subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-charcoal-500">Shipping</span>
                  <span>{shippingFee === 0 ? "Free" : formatPrice(shippingFee)}</span>
                </div>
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
            </div>
          </aside>
        </form>

      </div>
    </div>
  );
}
