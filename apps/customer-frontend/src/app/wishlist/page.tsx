"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Heart } from "lucide-react";
import MGKProductCard from "@/components/product/MGKProductCard";
import { CustomerApiError, clearSession, customerApi, getToken, setToken } from "@/lib/api";
import { toggleWishlist } from "@/lib/commerce-client";
import type { WishlistItem, Product } from "@/types";

export default function WishlistPage() {
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    if (!getToken()) {
      setAuthed(false);
      setItems([]);
      setLoading(false);
      return;
    }
    setAuthed(true);
    setLoading(true);
    try {
      const res = await customerApi<{ data: WishlistItem[] }>("/api/wishlist");
      setItems(res.data || []);
    } catch (err) {
      if (err instanceof CustomerApiError && err.status === 401) {
        try {
          await clearSession();
        } catch {
          setToken(null);
        }
        window.location.replace("/login?next=/wishlist");
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load wishlist");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function remove(productId: string) {
    try {
      await toggleWishlist(productId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    }
  }

  if (loading) {
    return (
      <div className="mgk-container py-20 text-center text-charcoal-500">Loading wishlist…</div>
    );
  }

  if (!authed) {
    return (
      <div className="mgk-container py-20 text-center">
        <Heart className="w-12 h-12 text-charcoal-300 mx-auto mb-4" />
        <h1 className="text-2xl font-bold mb-2" style={{ fontFamily: "var(--font-display)" }}>
          Sign in to view wishlist
        </h1>
        <Link href="/login?next=/wishlist" className="mgk-btn mgk-btn-primary mt-4">
          Sign in
        </Link>
      </div>
    );
  }

  const products = items
    .map((i) => i.product)
    .filter((p): p is Product => Boolean(p));

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-charcoal-900 text-white py-10">
        <div className="mgk-container">
          <h1 className="text-3xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Wishlist
          </h1>
          <p className="text-charcoal-400 mt-1">{products.length} saved item(s)</p>
        </div>
      </div>

      <div className="mgk-container py-8">
        {error && <p className="text-sm text-burgundy-600 mb-4">{error}</p>}

        {products.length === 0 ? (
          <div className="text-center py-16">
            <Heart className="w-12 h-12 text-charcoal-300 mx-auto mb-4" />
            <h2 className="text-xl font-semibold mb-2">No saved items yet</h2>
            <Link href="/shop" className="mgk-btn mgk-btn-primary mt-4">
              Browse jewellery
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6">
            {items.map((item) =>
              item.product ? (
                <div key={item.id} className="relative">
                  <MGKProductCard product={item.product} />
                  <button
                    type="button"
                    onClick={() => remove(item.product_id)}
                    className="absolute top-3 right-3 z-20 bg-white/90 rounded-full px-2 py-1 text-xs font-semibold text-burgundy-600 shadow"
                  >
                    Remove
                  </button>
                </div>
              ) : null
            )}
          </div>
        )}
      </div>
    </div>
  );
}
