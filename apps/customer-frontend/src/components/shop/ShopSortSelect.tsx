"use client";

import { useRouter, useSearchParams } from "next/navigation";

export default function ShopSortSelect({ current }: { current: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  return (
    <select
      className="mgk-input text-sm py-2 w-auto"
      value={current}
      onChange={(e) => {
        const params = new URLSearchParams(searchParams.toString());
        if (e.target.value === "popular") params.delete("sortBy");
        else params.set("sortBy", e.target.value);
        params.delete("page");
        const qs = params.toString();
        router.push(qs ? `/shop?${qs}` : "/shop");
      }}
    >
      <option value="popular">Most Popular</option>
      <option value="newest">Newest First</option>
      <option value="price_asc">Price: Low to High</option>
      <option value="price_desc">Price: High to Low</option>
      <option value="rating">Highest Rated</option>
    </select>
  );
}
