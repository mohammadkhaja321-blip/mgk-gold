"use client";

import { useState } from "react";
import MGKProductCard from "@/components/product/MGKProductCard";
import { customerApi } from "@/lib/api";
import type { Product } from "@/types";

export default function DiscoveryLoadMore({
  initialProducts,
  endpoint,
  sectionKey,
  total,
  pageSize = 12,
  excludeIds = [],
}: {
  initialProducts: Product[];
  endpoint: string;
  sectionKey: "categoryProducts" | "bestMatches";
  total: number;
  pageSize?: number;
  excludeIds?: string[];
}) {
  const [items, setItems] = useState<Product[]>(initialProducts);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const hasMore = items.length < total;

  async function loadMore() {
    if (loading || !hasMore) return;
    setLoading(true);
    setError("");
    const nextPage = page + 1;
    try {
      const sep = endpoint.includes("?") ? "&" : "?";
      const res = await customerApi<Record<string, unknown>>(
        `${endpoint}${sep}page=${nextPage}&pageSize=${pageSize}`
      );
      const nextRows = (Array.isArray(res[sectionKey]) ? res[sectionKey] : []) as Product[];
      const seen = new Set([...excludeIds, ...items.map((p) => p.id)]);
      const uniqueNew = nextRows.filter((p) => !seen.has(p.id));
      setItems((prev) => [...prev, ...uniqueNew]);
      setPage(nextPage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load more products.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
        {items.map((product, index) => (
          <MGKProductCard key={product.id} product={product} priority={index < 4} />
        ))}
      </div>

      {error && <p className="text-center text-xs text-red-600">{error}</p>}

      {hasMore && (
        <div className="text-center pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={loadMore}
            className="mgk-btn mgk-btn-secondary px-8"
          >
            {loading ? "Loading more…" : `Load more products (${total - items.length} remaining)`}
          </button>
        </div>
      )}
    </div>
  );
}
