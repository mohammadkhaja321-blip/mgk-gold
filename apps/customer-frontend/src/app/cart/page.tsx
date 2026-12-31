"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Minus,
  Plus,
  X,
  ShoppingBag,
  ArrowRight,
  Truck,
  ShieldCheck,
} from "lucide-react";
import { formatPrice, optimizeProductImage } from "@/lib/utils";
import { BannerSkeleton } from "@/components/ui/MGKSkeletons";
import { CustomerApiError, clearSession, customerApi, getToken, setToken } from "@/lib/api";
import {
  CART_CHANGED_EVENT,
  getCachedCartItemsByProduct,
  seedCartCache,
  setCartProductQty,
} from "@/lib/commerce-client";
import type { CartItem } from "@/types";

export default function CartPage() {
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [authed, setAuthed] = useState(true);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const itemVersions = useRef(new Map<string, number>());

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      if (!getToken()) {
        if (active) {
          setAuthed(false);
          setCartItems([]);
          setLoading(false);
        }
        return;
      }
      if (active) {
        setAuthed(true);
        setLoading(true);
        setError("");
      }
      try {
        const res = await customerApi<{ data: CartItem[] }>("/api/cart");
        const nextItems = res.data || [];
        seedCartCache(nextItems);
        if (active) setCartItems(nextItems);
      } catch (err) {
        if (err instanceof CustomerApiError && err.status === 401) {
          try {
            await clearSession();
          } catch {
            setToken(null);
          }
          window.location.replace("/login?next=/cart");
          return;
        }
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load cart");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadInitial();

    // Keep cart rows strictly synchronized with the shared cart cache / header badge
    const onCartSynced = () => {
      const cached = getCachedCartItemsByProduct();
      if (!cached) return;
      setCartItems((current) => {
        let changed = false;
        const next = current
          .filter((item) => {
            const entry = cached.get(item.product_id);
            if (!entry || entry.quantity <= 0) {
              changed = true;
              return false;
            }
            return true;
          })
          .map((item) => {
            const entry = cached.get(item.product_id);
            if (entry && (entry.quantity !== item.quantity || (entry.itemId && !entry.itemId.startsWith("pending:") && entry.itemId !== item.id))) {
              changed = true;
              return {
                ...item,
                id: entry.itemId && !entry.itemId.startsWith("pending:") ? entry.itemId : item.id,
                quantity: entry.quantity,
              };
            }
            return item;
          });
        return changed ? next : current;
      });
    };
    window.addEventListener(CART_CHANGED_EVENT, onCartSynced);
    return () => {
      active = false;
      window.removeEventListener(CART_CHANGED_EVENT, onCartSynced);
    };
  }, []);

  function changeQty(item: CartItem, next: number) {
    const stock = item.product?.stock_quantity;
    if (typeof stock === "number" && next > item.quantity && next > stock) {
      setError(`Only ${stock} left in stock for ${item.product?.name || "this item"}.`);
      return;
    }

    const nextQty = Math.max(0, next);
    const version = (itemVersions.current.get(item.id) ?? 0) + 1;
    itemVersions.current.set(item.id, version);
    setError("");

    const prevIndex = cartItems.findIndex((x) => x.id === item.id);
    const prevItem = prevIndex >= 0 ? cartItems[prevIndex] : item;

    // Instant UI update — never blanks the screen or waits for GET /api/cart
    setCartItems((current) =>
      nextQty <= 0
        ? current.filter((x) => x.id !== item.id)
        : current.map((x) => (x.id === item.id ? { ...x, quantity: nextQty } : x))
    );

    void setCartProductQty(item.product_id, nextQty, item.id).catch((err) => {
      if (itemVersions.current.get(item.id) !== version) return;
      setCartItems((current) => {
        if (current.some((x) => x.id === item.id)) {
          return current.map((x) => (x.id === item.id ? prevItem : x));
        }
        const restored = [...current];
        const insertAt = prevIndex >= 0 ? Math.min(prevIndex, restored.length) : restored.length;
        restored.splice(insertAt, 0, prevItem);
        return restored;
      });
      setError(err instanceof Error ? err.message : "Update failed");
    });
  }

  function remove(item: CartItem) {
    changeQty(item, 0);
  }

  const totalUnits = cartItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const subtotal = cartItems.reduce(
    (sum, item) => sum + Number(item.product?.price || 0) * item.quantity,
    0
  );
  const shipping = subtotal >= 999 || subtotal === 0 ? 0 : 99;
  const total = subtotal + shipping;

  if (loading) {
    return (
      <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading cart">
        <BannerSkeleton />
        <div className="mgk-container py-8 grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex gap-4 p-4 bg-white rounded-2xl border border-charcoal-100">
                <div className="w-24 h-24 rounded-xl animate-shimmer flex-shrink-0" />
                <div className="flex-1 space-y-2.5 py-1">
                  <div className="h-4 w-2/3 rounded-md animate-shimmer" />
                  <div className="h-3.5 w-24 rounded-md animate-shimmer" />
                  <div className="h-9 w-28 rounded-lg animate-shimmer mt-2" />
                </div>
              </div>
            ))}
          </div>
          <div className="bg-white rounded-2xl border border-charcoal-100 p-6 h-fit space-y-3">
            <div className="h-5 w-36 rounded-md animate-shimmer" />
            <div className="h-4 w-full rounded-md animate-shimmer" />
            <div className="h-4 w-full rounded-md animate-shimmer" />
            <div className="h-11 w-full rounded-lg animate-shimmer mt-4" />
          </div>
        </div>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="mgk-container py-20 text-center">
        <ShoppingBag className="w-12 h-12 text-charcoal-300 mx-auto mb-4" />
        <h1 className="text-2xl font-bold mb-2" style={{ fontFamily: "var(--font-display)" }}>
          Sign in to view your cart
        </h1>
        <p className="text-charcoal-500 mb-6">Your cart is saved to your account.</p>
        <Link href="/login?next=/cart" className="mgk-btn mgk-btn-primary">
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-charcoal-900 text-white py-10">
        <div className="mgk-container">
          <h1 className="text-3xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Shopping Cart
          </h1>
          <p className="text-charcoal-400 mt-1">
            {cartItems.length} product(s) · {totalUnits} unit(s)
          </p>
        </div>
      </div>

      <div className="mgk-container py-8">
        {error && (
          <p className="mb-4 text-sm text-burgundy-600 bg-burgundy-50 border border-burgundy-100 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        {cartItems.length === 0 ? (
          <div className="text-center py-16">
            <ShoppingBag className="w-12 h-12 text-charcoal-300 mx-auto mb-4" />
            <h2 className="text-xl font-semibold mb-2">Your cart is empty</h2>
            <Link href="/shop" className="mgk-btn mgk-btn-primary mt-4">
              Continue shopping
            </Link>
          </div>
        ) : (
          <div className="grid lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-4">
              {cartItems.map((item) => {
                const stock = item.product?.stock_quantity;
                const atStockLimit = typeof stock === "number" && item.quantity >= stock;
                return (
                  <div
                    key={item.id}
                    className="flex gap-4 p-4 bg-white rounded-2xl border border-charcoal-100"
                  >
                    <Link
                      href={`/product/${item.product?.slug || ""}`}
                      className="relative w-24 h-24 rounded-xl overflow-hidden bg-cream-100 flex-shrink-0"
                    >
                      <Image
                        src={
                          failedImages.has(item.id)
                            ? "/product-placeholder.svg"
                            : optimizeProductImage(
                                item.product?.cloudinary_image ||
                                  item.product?.images?.[0]?.image_url,
                                240
                              )
                        }
                        alt={item.product?.name || "Product"}
                        fill
                        sizes="96px"
                        className="object-cover"
                        onError={() => {
                          setFailedImages((prev) => {
                            if (prev.has(item.id)) return prev;
                            const next = new Set(prev);
                            next.add(item.id);
                            return next;
                          });
                        }}
                      />
                    </Link>
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between gap-2">
                        <div>
                          <Link
                            href={`/product/${item.product?.slug || ""}`}
                            className="font-semibold text-charcoal-800 hover:text-gold-600"
                          >
                            {item.product?.name || "Product"}
                          </Link>
                          <p className="text-sm text-charcoal-400 mt-0.5">
                            {formatPrice(Number(item.product?.price || 0))}
                          </p>
                          {atStockLimit && (
                            <p className="text-xs font-medium text-burgundy-600 mt-0.5">
                              Max stock reached ({stock})
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => remove(item)}
                          className="text-charcoal-400 hover:text-burgundy-600 active:scale-90 transition-transform"
                          aria-label="Remove"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-3 mt-3">
                        <div className="flex items-center border border-charcoal-200 rounded-lg overflow-hidden shadow-xs">
                          <button
                            type="button"
                            className="p-2 hover:bg-charcoal-100 active:scale-90 transition-all cursor-pointer"
                            aria-label={item.quantity === 1 ? "Remove from cart" : "Decrease quantity"}
                            onClick={() => changeQty(item, Math.max(0, item.quantity - 1))}
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center text-sm font-semibold">{item.quantity}</span>
                          <button
                            type="button"
                            className="p-2 hover:bg-charcoal-100 active:scale-90 transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                            aria-label={atStockLimit ? "Stock limit reached" : "Increase quantity"}
                            disabled={atStockLimit}
                            onClick={() => changeQty(item, item.quantity + 1)}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="font-semibold ml-auto">
                          {formatPrice(Number(item.product?.price || 0) * item.quantity)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <aside className="bg-white rounded-2xl border border-charcoal-100 p-6 h-fit sticky top-24">
              <h2 className="font-semibold text-lg mb-4">Order summary</h2>
              <div className="space-y-2 text-sm mb-4">
                <div className="flex justify-between">
                  <span className="text-charcoal-500">Subtotal</span>
                  <span>{formatPrice(subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-charcoal-500">Shipping</span>
                  <span>{shipping === 0 ? "Free" : formatPrice(shipping)}</span>
                </div>
                <div className="flex justify-between font-bold text-base pt-3 border-t border-charcoal-100">
                  <span>Total</span>
                  <span>{formatPrice(total)}</span>
                </div>
              </div>
              <Link href="/checkout" className="mgk-btn mgk-btn-primary w-full mb-3">
                Checkout <ArrowRight className="w-4 h-4" />
              </Link>
              <div className="flex items-center gap-4 text-xs text-charcoal-400 justify-center">
                <span className="flex items-center gap-1">
                  <Truck className="w-3.5 h-3.5" /> Free over ₹999
                </span>
                <span className="flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" /> Secure
                </span>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
