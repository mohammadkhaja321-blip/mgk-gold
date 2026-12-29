"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";

type LiveSearchProps = {
  initialValue?: string;
  category?: string;
  className?: string;
  placeholder?: string;
};

export default function LiveSearch({
  initialValue = "",
  category,
  className = "",
  placeholder = "Search jewellery...",
}: LiveSearchProps) {
  const router = useRouter();
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  useEffect(() => {
    if (value === initialValue) return;

    const timer = window.setTimeout(() => {
      const params = new URLSearchParams();
      const query = value.trim();
      if (query) params.set("search", query);
      if (category && category !== "all") params.set("category", category);
      const queryString = params.toString();
      router.replace(queryString ? `/shop?${queryString}` : "/shop");
    }, 300);

    return () => window.clearTimeout(timer);
  }, [category, initialValue, router, value]);

  return (
    <div className={`mgk-header-search relative ${className}`}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const query = value.trim();
          const params = new URLSearchParams();
          if (query) params.set("search", query);
          if (category && category !== "all") params.set("category", category);
          const queryString = params.toString();
          router.push(queryString ? `/shop?${queryString}` : "/shop");
        }}
      >
        <input
          type="text"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          aria-label="Search products"
          className="mgk-input mgk-search-input"
        />
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-charcoal-400" />
      </form>
    </div>
  );
}
