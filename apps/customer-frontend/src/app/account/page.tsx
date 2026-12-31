"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { User, Package, MapPin, Heart, LogOut, TicketPercent, Bell, Copy, Check, Loader2, Edit3, Trash2, AlertTriangle, X } from "lucide-react";
import { clearCartCache } from "@/lib/commerce-client";
import { formatPrice, optimizeProductImage } from "@/lib/utils";
import {
  CustomerApiError,
  customerApi,
  getToken,
  clearSession,
} from "@/lib/api";
import { openRazorpayCheckout, type RazorpayPaymentResult } from "@/lib/razorpay";
import { detectDeliveryAddress, stageLabel, type LocationStage } from "@/lib/location";
import OrderTrackingModal from "@/components/shipping/OrderTrackingModal";
import type { Address, Order, Profile, PromotionNotification } from "@/types";

type Tab = "orders" | "coupons" | "addresses" | "profile";

type MyCouponItem = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  assigned_reason?: string | null;
  discount_type: string;
  discount_value: number;
  min_order_paise: number | null;
  max_discount_paise: number | null;
  terms_text: string | null;
  status?: string;
  expires_at: string | null;
};

type MyCouponsResponse = {
  available: MyCouponItem[];
  used: MyCouponItem[];
  expired: MyCouponItem[];
  revoked: MyCouponItem[];
  public_offers: MyCouponItem[];
  notifications: PromotionNotification[];
};

function statusClass(status: string) {
  const s = status.toLowerCase();
  if (s === "delivered") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (s === "cancelled" || s === "returned") return "bg-red-50 text-red-700 border-red-200";
  if (s === "shipped" || s === "processing") return "bg-blue-50 text-blue-700 border-blue-200";
  return "bg-amber-50 text-amber-700 border-amber-200";
}

export default function AccountPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<Tab>("orders");
  const [loading, setLoading] = useState(true);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [myCoupons, setMyCoupons] = useState<MyCouponsResponse | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState({ full_name: "", phone: "", birth_date: "" });
  const [saving, setSaving] = useState(false);
  const [paymentBusyOrderId, setPaymentBusyOrderId] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [trackingOrder, setTrackingOrder] = useState<{ id: string; order_number: string } | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [locatingAddr, setLocatingAddr] = useState(false);
  const [addrLocStage, setAddrLocStage] = useState<LocationStage>("idle");
  const [addrLocMsg, setAddrLocMsg] = useState("");
  const [addrLocErr, setAddrLocErr] = useState("");
  const [addrForm, setAddrForm] = useState({
    full_name: "",
    phone: "",
    address_line1: "",
    address_line2: "",
    city: "",
    state: "",
    pincode: "",
    is_default: true,
  });

  async function load() {
    if (!getToken()) {
      router.replace("/login?next=/account");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [me, ord, addr, cpn] = await Promise.all([
        customerApi<{ profile: Profile | null }>("/api/auth/me"),
        customerApi<{ data: Order[] }>("/api/orders"),
        customerApi<{ data: Address[] }>("/api/addresses"),
        customerApi<MyCouponsResponse>("/api/coupons/my").catch(() => null),
      ]);
      setProfile(me.profile);
      setOrders(ord.data || []);
      setAddresses(addr.data || []);
      setMyCoupons(cpn);
      setProfileForm({
        full_name: me.profile?.full_name || "",
        phone: me.profile?.phone || "",
        birth_date: me.profile?.birth_date || "",
      });
    } catch (err) {
      if (err instanceof CustomerApiError && err.status === 401) {
        setRedirecting(true);
        try {
          await clearSession();
        } catch (clearError) {
          console.error("Failed to clear the expired customer session:", clearError);
        }
        router.replace("/login?next=/account");
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load account");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reqTab = params.get("tab");
    if (reqTab === "orders" || reqTab === "coupons" || reqTab === "addresses" || reqTab === "profile") {
      setActiveTab(reqTab);
    }
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const hasActivePending = orders.some(
      (o) =>
        o.payment_provider === "razorpay" &&
        o.payment_status === "pending" &&
        o.payment_expires_at
    );
    if (!hasActivePending) return;
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [orders]);

  async function cancelOrder(orderId: string) {
    if (!confirm("Cancel this order and release reserved stock?")) return;
    setCancellingOrderId(orderId);
    setError("");
    try {
      await customerApi(`/api/orders/${orderId}/cancel`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel order.");
    } finally {
      setCancellingOrderId(null);
    }
  }

  async function signOut() {
    await clearSession();
    router.push("/login");
  }

  async function handleDeleteAccount(e: FormEvent) {
    e.preventDefault();
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE" || deletingAccount) return;
    setDeletingAccount(true);
    setDeleteError("");
    try {
      await customerApi("/api/auth/account", {
        method: "DELETE",
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      clearCartCache();
      await clearSession().catch(() => undefined);
      setDeleteModalOpen(false);
      router.replace("/login?deleted=1");
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Could not delete account. Please try again."
      );
      setDeletingAccount(false);
    }
  }

  async function retryPayment(order: Order) {
    setPaymentBusyOrderId(order.id);
    setError("");
    try {
      const rpOrder = await customerApi<{
        razorpay_order_id: string;
        amount: number;
        key_id?: string;
      }>("/api/payments/create-order", {
        method: "POST",
        body: JSON.stringify({ orderId: order.id }),
      });

      await openRazorpayCheckout({
        orderNumber: order.order_number,
        razorpayOrderId: rpOrder.razorpay_order_id,
        amount: rpOrder.amount,
        keyId: rpOrder.key_id,
        customerName: profile?.full_name || order.shipping_address?.full_name || undefined,
        customerEmail: profile?.email || undefined,
        customerPhone: profile?.phone || order.shipping_address?.phone || undefined,
        onSuccess: async (result: RazorpayPaymentResult) => {
          try {
            await customerApi("/api/payments/verify", {
              method: "POST",
              body: JSON.stringify({
                razorpay_order_id: result.razorpay_order_id,
                razorpay_payment_id: result.razorpay_payment_id,
                razorpay_signature: result.razorpay_signature,
                orderId: order.id,
              }),
            });
            await load();
          } catch (paymentError) {
            setError(
              paymentError instanceof Error
                ? paymentError.message
                : "Payment verification failed. Contact support if amount was deducted."
            );
          } finally {
            setPaymentBusyOrderId(null);
          }
        },
        onDismiss: () => {
          setPaymentBusyOrderId(null);
          setError("Payment was not completed. You can retry before this order's reservation expires.");
        },
        onError: (paymentError) => {
          setPaymentBusyOrderId(null);
          setError(`Payment failed: ${paymentError.description || paymentError.reason || "Unknown error"}`);
        },
      });
    } catch (paymentError) {
      setPaymentBusyOrderId(null);
      setError(paymentError instanceof Error ? paymentError.message : "Could not retry payment.");
    }
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const updated = await customerApi<Profile>("/api/auth/me", {
        method: "PATCH",
        body: JSON.stringify({
          full_name: profileForm.full_name,
          phone: profileForm.phone,
          birth_date: profileForm.birth_date || null,
        }),
      });
      setProfile(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function markNotificationRead(id: string) {
    await customerApi(`/api/coupons/notifications/${id}/read`, { method: "POST" }).catch(() => null);
    setMyCoupons((prev) =>
      prev
        ? {
            ...prev,
            notifications: prev.notifications.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
          }
        : prev
    );
  }

  function copyCouponCode(code: string) {
    navigator.clipboard?.writeText(code).catch(() => null);
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode((c) => (c === code ? null : c)), 2000);
  }

  async function detectForAccountAddress() {
    if (locatingAddr) return;
    setLocatingAddr(true);
    setAddrLocMsg("");
    setAddrLocErr("");
    setAddrLocStage("requesting_permission");
    try {
      const geo = await detectDeliveryAddress((st) => setAddrLocStage(st));
      setAddrForm((prev) => ({
        ...prev,
        address_line1: geo.address_line1 || prev.address_line1,
        address_line2: geo.address_line2 || prev.address_line2,
        city: geo.city || prev.city,
        state: geo.state || prev.state,
        pincode: geo.pincode || prev.pincode,
      }));
      setAddrLocMsg(
        geo.approximate
          ? `Approximate location detected (${geo.formatted_address}). Please complete your exact street & PIN code.`
          : `Location detected! Please verify all fields before saving. ${geo.warnings?.join(" ") || ""}`
      );
    } catch (err) {
      setAddrLocErr(err instanceof Error ? err.message : "Could not detect location.");
    } finally {
      setLocatingAddr(false);
    }
  }

  function startEditAddress(a: Address) {
    setEditingAddressId(a.id);
    setAddrLocMsg("");
    setAddrLocErr("");
    setAddrForm({
      full_name: a.full_name,
      phone: a.phone,
      address_line1: a.address_line1,
      address_line2: a.address_line2 || "",
      city: a.city,
      state: a.state,
      pincode: a.pincode,
      is_default: a.is_default,
    });
  }

  async function addAddress(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = {
        ...addrForm,
        address_line2: addrForm.address_line2 || null,
      };
      if (editingAddressId) {
        await customerApi(`/api/addresses/${editingAddressId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await customerApi("/api/addresses", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      setEditingAddressId(null);
      setAddrLocMsg("");
      setAddrForm({
        full_name: "",
        phone: "",
        address_line1: "",
        address_line2: "",
        city: "",
        state: "",
        pincode: "",
        is_default: false,
      });
      await load();
      setActiveTab("addresses");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save address");
    } finally {
      setSaving(false);
    }
  }

  async function deleteAddress(id: string) {
    if (!confirm("Delete this address?")) return;
    try {
      await customerApi(`/api/addresses/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  if (loading || redirecting) {
    return (
      <div className="mgk-container py-20 text-center text-charcoal-500">Loading account…</div>
    );
  }

  const initials = (profile?.full_name || profile?.email || "MG")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="py-12 bg-charcoal-50 min-h-screen">
      <div className="mgk-container">
        <div className="bg-gradient-to-r from-charcoal-900 via-charcoal-800 to-burgundy-950 text-white rounded-2xl p-6 md:p-8 mb-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-gold-500/20 text-gold-400 font-bold text-2xl flex items-center justify-center border border-gold-500/30">
              {initials}
            </div>
            <div>
              <h1
                className="text-2xl md:text-3xl font-bold mgk-text-gold"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Welcome back, {profile?.full_name || "Customer"}
              </h1>
              <p className="text-xs text-charcoal-300 mt-1">
                {profile?.email || "—"}
                {profile?.created_at
                  ? ` • Member since ${new Date(profile.created_at).getFullYear()}`
                  : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="mgk-btn mgk-btn-secondary text-white border-white/20 hover:bg-white/10"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>

        {error && (
          <p className="mb-4 text-sm text-burgundy-600 bg-burgundy-50 border border-burgundy-100 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
          <div className="lg:col-span-1">
            <div className="bg-white rounded-2xl border border-charcoal-100 p-3 space-y-1">
              {(
                [
                  { id: "orders", label: "My Orders", icon: Package },
                  { id: "coupons", label: "My Coupons", icon: TicketPercent },
                  { id: "addresses", label: "Saved Addresses", icon: MapPin },
                  { id: "profile", label: "Account Profile", icon: User },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
                    activeTab === tab.id
                      ? "bg-gold-50 text-gold-700 font-bold"
                      : "text-charcoal-600 hover:bg-charcoal-50"
                  }`}
                >
                  <tab.icon className="w-4 h-4" />
                  {tab.label}
                </button>
              ))}
              <Link
                href="/wishlist"
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold text-charcoal-600 hover:bg-charcoal-50"
              >
                <Heart className="w-4 h-4" />
                Wishlist
              </Link>
              <Link
                href="/account/partner"
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold text-charcoal-600 hover:bg-charcoal-50"
              >
                <span className="w-4 h-4 text-gold-600">₹</span>
                Become a Partner
              </Link>
            </div>
          </div>

          <div className="lg:col-span-3">
            {activeTab === "orders" && (
              <div className="space-y-6">
                <h2
                  className="text-xl font-bold text-charcoal-900 mb-4"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  Order History
                </h2>
                {orders.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-charcoal-100 p-8 text-center">
                    <p className="text-charcoal-500 mb-4">No orders yet.</p>
                    <Link href="/shop" className="mgk-btn mgk-btn-primary">
                      Start shopping
                    </Link>
                  </div>
                ) : (
                  orders.map((order) => (
                    <div
                      key={order.id}
                      className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between border-b border-charcoal-100 pb-4 gap-3">
                        <div>
                          <span className="text-xs text-charcoal-400 block">Order ID</span>
                          <span className="font-semibold text-sm text-charcoal-900">
                            {order.order_number}
                          </span>
                        </div>
                        <div>
                          <span className="text-xs text-charcoal-400 block">Date</span>
                          <span className="text-sm text-charcoal-700">
                            {new Date(order.created_at).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                        </div>
                        <div>
                          <span className="text-xs text-charcoal-400 block">Status</span>
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${statusClass(order.status)}`}
                          >
                            {order.status}
                          </span>
                        </div>
                        <div>
                          <span className="text-xs text-charcoal-400 block">Total</span>
                          <span className="font-bold text-sm mgk-price">
                            {formatPrice(Number(order.total))}
                          </span>
                        </div>
                      </div>
                      <div className="space-y-2">
                        {(order.items || []).map((item) => (
                          <div key={item.id} className="flex items-center justify-between gap-3 text-sm py-1">
                            <div className="flex items-center gap-3 min-w-0">
                              {item.product?.cloudinary_image && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={optimizeProductImage(item.product.cloudinary_image, 120)}
                                  alt={item.product_name_snapshot}
                                  className="w-10 h-10 rounded-lg object-cover border border-charcoal-100 flex-shrink-0"
                                />
                              )}
                              <span className="text-charcoal-800 truncate">
                                {item.product_name_snapshot} × {item.quantity}
                              </span>
                            </div>
                            <span className="font-medium text-charcoal-900 flex-shrink-0">
                              {formatPrice(Number(item.total_price))}
                            </span>
                          </div>
                        ))}
                      </div>
                      {(Number(order.discount) > 0 || Number(order.shipping_fee) > 0) && (
                        <div className="border-t border-charcoal-100 pt-2 space-y-1 text-xs text-charcoal-500">
                          <div className="flex justify-between">
                            <span>Subtotal</span>
                            <span>{formatPrice(Number(order.subtotal))}</span>
                          </div>
                          {Number(order.discount) > 0 && (
                            <div className="flex justify-between text-emerald-600">
                              <span>Discount{order.coupon_code ? ` (${order.coupon_code})` : ""}</span>
                              <span>-{formatPrice(Number(order.discount))}</span>
                            </div>
                          )}
                          {Number(order.shipping_fee) > 0 && (
                            <div className="flex justify-between">
                              <span>Shipping</span>
                              <span>{formatPrice(Number(order.shipping_fee))}</span>
                            </div>
                          )}
                          <div className="flex justify-between font-semibold text-charcoal-800">
                            <span>Paid</span>
                            <span>{formatPrice(Number(order.total))}</span>
                          </div>
                        </div>
                      )}
                      <p className="text-xs text-charcoal-400 capitalize">
                        Payment: {order.payment_status}
                        {order.payment_provider ? ` · ${order.payment_provider}` : ""}
                        {order.reservation_status && order.reservation_status !== "NONE"
                          ? ` · Reservation: ${order.reservation_status.toLowerCase()}`
                          : ""}
                      </p>
                      {order.reconciliation_status === "REFUND_REQUIRED" && (
                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                          Refund required: {order.failure_reason || "Payment arrived after stock sold out."}
                        </p>
                      )}
                      {order.reconciliation_status === "REFUND_INITIATED" && (
                        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Refund has been initiated for this order.
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {order.payment_provider === "razorpay" &&
                          order.payment_status === "pending" &&
                          order.status === "pending" &&
                          order.payment_expires_at &&
                          (Date.parse(order.payment_expires_at) > nowMs ? (
                            <button
                              type="button"
                              onClick={() => retryPayment(order)}
                              disabled={paymentBusyOrderId !== null}
                              className="mgk-btn mgk-btn-primary"
                            >
                              {paymentBusyOrderId === order.id ? "Opening payment…" : "Retry payment"}
                            </button>
                          ) : (
                            <p className="text-xs text-red-600">
                              Payment reservation expired. Please place a new order.
                            </p>
                          ))}
                        {order.status !== "cancelled" && (
                          <button
                            type="button"
                            onClick={() => setTrackingOrder({ id: order.id, order_number: order.order_number })}
                            className="mgk-btn mgk-btn-secondary text-xs"
                          >
                            Track shipment
                          </button>
                        )}
                        {["pending", "confirmed", "processing"].includes(order.status) && (
                          <button
                            type="button"
                            onClick={() => cancelOrder(order.id)}
                            disabled={cancellingOrderId === order.id}
                            className="mgk-btn mgk-btn-secondary text-xs"
                          >
                            {cancellingOrderId === order.id ? "Cancelling…" : "Cancel order"}
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === "coupons" && (
              <div className="space-y-6">
                <h2
                  className="text-xl font-bold text-charcoal-900"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  My Coupons &amp; Rewards
                </h2>

                {myCoupons?.notifications && myCoupons.notifications.some((n) => !n.is_read) && (
                  <div className="space-y-2">
                    {myCoupons.notifications
                      .filter((n) => !n.is_read)
                      .slice(0, 3)
                      .map((n) => (
                        <div
                          key={n.id}
                          className="bg-gold-50 border border-gold-200 rounded-2xl p-4 flex items-start justify-between gap-3"
                        >
                          <div className="flex items-start gap-2.5">
                            <Bell className="w-4 h-4 text-gold-700 mt-0.5 flex-shrink-0" />
                            <div>
                              <div className="font-semibold text-sm text-charcoal-900">{n.title}</div>
                              <p className="text-xs text-charcoal-600 mt-0.5">{n.message}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => markNotificationRead(n.id)}
                            className="text-xs font-semibold text-gold-800 hover:underline flex-shrink-0"
                          >
                            Dismiss
                          </button>
                        </div>
                      ))}
                  </div>
                )}

                {([
                  { title: "Available Rewards", items: myCoupons?.available || [], badge: "bg-emerald-50 text-emerald-700 border-emerald-200", canCopy: true },
                  { title: "Storewide Offers", items: myCoupons?.public_offers || [], badge: "bg-gold-50 text-gold-800 border-gold-200", canCopy: true },
                  { title: "Used Coupons", items: myCoupons?.used || [], badge: "bg-charcoal-100 text-charcoal-600 border-charcoal-200", canCopy: false },
                  { title: "Expired Coupons", items: myCoupons?.expired || [], badge: "bg-red-50 text-red-700 border-red-200", canCopy: false },
                  { title: "Revoked Coupons", items: myCoupons?.revoked || [], badge: "bg-red-50 text-red-700 border-red-200", canCopy: false },
                ] as const).map((section) =>
                  section.items.length === 0 && section.title !== "Available Rewards" ? null : (
                    <div key={section.title} className="space-y-3">
                      <h3 className="text-sm font-bold text-charcoal-700">{section.title}</h3>
                      {section.items.length === 0 ? (
                        <div className="bg-white rounded-2xl border border-charcoal-100 p-6 text-sm text-charcoal-500">
                          No personal rewards assigned yet. Complete orders or add your birthday in your profile to unlock exclusive offers!
                        </div>
                      ) : (
                        <div className="grid sm:grid-cols-2 gap-4">
                          {section.items.map((c) => (
                            <div
                              key={`${section.title}-${c.id}`}
                              className="bg-white rounded-2xl border border-charcoal-100 p-4 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-bold text-xs px-2.5 py-1 rounded-lg bg-cream-50 border border-dashed border-gold-400 text-gold-900">
                                  {c.code}
                                </span>
                                {section.canCopy ? (
                                  <button
                                    type="button"
                                    onClick={() => copyCouponCode(c.code)}
                                    className="text-xs font-semibold text-gold-700 flex items-center gap-1 hover:underline"
                                  >
                                    {copiedCode === c.code ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                    {copiedCode === c.code ? "Copied" : "Copy"}
                                  </button>
                                ) : (
                                  <span className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full border ${section.badge}`}>
                                    {c.status || "unavailable"}
                                  </span>
                                )}
                              </div>
                              <div className="font-semibold text-sm text-charcoal-900">{c.name}</div>
                              <div className="text-xs text-charcoal-600">
                                {c.discount_type === "free_shipping"
                                  ? "Free Shipping"
                                  : c.discount_type === "fixed"
                                    ? `Flat ₹${c.discount_value.toLocaleString("en-IN")} off`
                                    : `${c.discount_value}% off${
                                        c.max_discount_paise
                                          ? ` (up to ${formatPrice(c.max_discount_paise / 100)})`
                                          : ""
                                      }`}
                                {c.min_order_paise ? ` · Min order ${formatPrice(c.min_order_paise / 100)}` : ""}
                              </div>
                              {(c.description || c.assigned_reason) && (
                                <p className="text-xs text-charcoal-500">{c.description || c.assigned_reason}</p>
                              )}
                              {c.expires_at && (
                                <p className="text-[11px] text-charcoal-400">
                                  {section.canCopy ? "Expires " : "Ended "}
                                  {new Date(c.expires_at).toLocaleDateString("en-IN")}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                )}
              </div>
            )}

            {activeTab === "addresses" && (
              <div className="space-y-6">
                <div className="bg-white rounded-2xl border border-charcoal-100 p-6">
                  <h2
                    className="text-xl font-bold text-charcoal-900 mb-4"
                    style={{ fontFamily: "var(--font-heading)" }}
                  >
                    Saved Shipping Addresses
                  </h2>
                  {addresses.length === 0 ? (
                    <p className="text-sm text-charcoal-500 mb-4">No addresses saved yet.</p>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-4 mb-6">
                      {addresses.map((a) => (
                        <div
                          key={a.id}
                          className={`border rounded-xl p-4 ${
                            a.is_default
                              ? "border-gold-200 bg-gold-50/40"
                              : "border-charcoal-100"
                          }`}
                        >
                          {a.is_default && (
                            <span className="text-xs font-bold text-gold-700 uppercase tracking-wider">
                              Default
                            </span>
                          )}
                          <p className="font-semibold text-charcoal-900 text-sm mt-1">{a.full_name}</p>
                          <p className="text-xs text-charcoal-600 mt-1 leading-relaxed">
                            {a.address_line1}
                            {a.address_line2 ? `, ${a.address_line2}` : ""}
                            <br />
                            {a.city}, {a.state} - {a.pincode}
                          </p>
                          <p className="text-xs text-charcoal-500 mt-2">Phone: {a.phone}</p>
                          <div className="flex items-center gap-4 mt-3">
                            <button
                              type="button"
                              onClick={() => startEditAddress(a)}
                              className="text-xs text-gold-700 font-semibold inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteAddress(a.id)}
                              className="text-xs text-burgundy-600 font-semibold"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <form onSubmit={addAddress} className="border-t border-charcoal-100 pt-4 grid md:grid-cols-2 gap-3">
                    <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold text-sm">
                        {editingAddressId ? "Edit saved address" : "Add address"}
                      </h3>
                      <button
                        type="button"
                        onClick={detectForAccountAddress}
                        disabled={locatingAddr}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-gold-400 bg-gold-50 px-3 py-1.5 text-xs font-semibold text-gold-900 hover:bg-gold-100 disabled:opacity-60"
                      >
                        {locatingAddr ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5 text-gold-700" />}
                        {locatingAddr ? stageLabel(addrLocStage) : "Find Location"}
                      </button>
                    </div>
                    {addrLocErr && <p className="md:col-span-2 text-xs text-burgundy-700 bg-burgundy-50 border border-burgundy-200 rounded-lg px-3 py-2">{addrLocErr}</p>}
                    {addrLocMsg && <p className="md:col-span-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{addrLocMsg}</p>}
                    {(
                      [
                        ["full_name", "Full name"],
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
                          maxLength={key === "pincode" ? 6 : undefined}
                          inputMode={key === "pincode" || key === "phone" ? "numeric" : undefined}
                          value={addrForm[key]}
                          onChange={(e) =>
                            setAddrForm({
                              ...addrForm,
                              [key]: key === "pincode" ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value,
                            })
                          }
                        />
                      </div>
                    ))}
                    <label className="flex items-center gap-2 text-sm md:col-span-2">
                      <input
                        type="checkbox"
                        checked={addrForm.is_default}
                        onChange={(e) =>
                          setAddrForm({ ...addrForm, is_default: e.target.checked })
                        }
                      />
                      Set as default
                    </label>
                    <div className="md:col-span-2 flex gap-2">
                      <button type="submit" className="mgk-btn mgk-btn-primary" disabled={saving}>
                        {saving ? "Saving…" : editingAddressId ? "Update address" : "Save address"}
                      </button>
                      {editingAddressId && (
                        <button
                          type="button"
                          className="mgk-btn mgk-btn-secondary"
                          onClick={() => {
                            setEditingAddressId(null);
                            setAddrForm({ full_name: "", phone: "", address_line1: "", address_line2: "", city: "", state: "", pincode: "", is_default: false });
                          }}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </form>
                </div>
              </div>
            )}

            {activeTab === "profile" && (
              <div className="space-y-6">
              <form
                onSubmit={saveProfile}
                className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-4"
              >
                <h2
                  className="text-xl font-bold text-charcoal-900 mb-4"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  Profile Information
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="mgk-label">Full Name</label>
                    <input
                      type="text"
                      className="mgk-input"
                      value={profileForm.full_name}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, full_name: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="mgk-label">Phone</label>
                    <input
                      type="text"
                      className="mgk-input"
                      value={profileForm.phone}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, phone: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="mgk-label">Email</label>
                    <input
                      type="email"
                      className="mgk-input bg-charcoal-50"
                      value={profile?.email || ""}
                      disabled
                    />
                  </div>
                  <div>
                    <label className="mgk-label">Birthday (unlock birthday rewards)</label>
                    <input
                      type="date"
                      className="mgk-input"
                      value={profileForm.birth_date}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, birth_date: e.target.value })
                      }
                    />
                  </div>
                </div>
                <button type="submit" className="mgk-btn mgk-btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Save Changes"}
                </button>
              </form>

              <section className="bg-white rounded-2xl border border-red-200 p-6 space-y-3">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h3 className="text-lg font-bold text-red-900">Delete Account</h3>
                    <p className="text-sm text-charcoal-700 leading-relaxed">
                      Permanently delete your account, profile, saved addresses, cart, wishlist,
                      reviews, and linked WhatsApp chat history. Completed order financial totals
                      are anonymized for legal/tax compliance. This action cannot be undone.
                    </p>
                    <p className="text-xs text-charcoal-500">
                      Read our{" "}
                      <Link href="/data-deletion" className="underline text-burgundy-700 font-medium">
                        Data Deletion Instructions
                      </Link>{" "}
                      and{" "}
                      <Link href="/terms-of-service" className="underline text-burgundy-700 font-medium">
                        Terms of Service
                      </Link>
                      .
                    </p>
                  </div>
                </div>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteConfirmText("");
                      setDeleteError("");
                      setDeleteModalOpen(true);
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-100 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" /> Delete account
                  </button>
                </div>
              </section>
              </div>
            )}
          </div>
        </div>
      </div>

      {trackingOrder && (
        <OrderTrackingModal
          orderId={trackingOrder.id}
          orderNumber={trackingOrder.order_number}
          onClose={() => setTrackingOrder(null)}
        />
      )}

      {deleteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
        >
          <div className="bg-white rounded-2xl border border-red-200 shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                <h2 id="delete-account-title" className="text-lg font-bold text-red-900">
                  Permanently Delete Account?
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                disabled={deletingAccount}
                className="text-charcoal-400 hover:text-charcoal-700"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-charcoal-700 leading-relaxed">
              This will permanently remove your login, profile, saved addresses, cart, wishlist,
              reviews, OTP records, and linked WhatsApp conversations.{" "}
              <strong>This action cannot be undone.</strong>
            </p>

            {deleteError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {deleteError}
              </p>
            )}

            <form onSubmit={handleDeleteAccount} className="space-y-3">
              <div>
                <label className="mgk-label text-xs">
                  Type <strong>DELETE</strong> to confirm
                </label>
                <input
                  type="text"
                  className="mgk-input"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                  required
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteModalOpen(false)}
                  disabled={deletingAccount}
                  className="mgk-btn mgk-btn-secondary text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={deleteConfirmText.trim().toUpperCase() !== "DELETE" || deletingAccount}
                  className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {deletingAccount ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Deleting…
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" /> Permanently Delete Account
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
