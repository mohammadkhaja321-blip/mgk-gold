"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { customerApi } from "@/lib/api";
import { formatPrice } from "@/lib/utils";
import VoiceSearchButton from "./VoiceSearchButton";

type SuggestionPayload = {
  categories: Array<{ name: string; slug: string }>;
  products: Array<{
    id: string;
    name: string;
    slug: string;
    price: number;
    image: string | null;
    categoryName: string | null;
  }>;
  terms: string[];
};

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
  placeholder = "Search jhumka, జుంకాలు, झुमका…",
}: LiveSearchProps) {
  const router = useRouter();
  const [value, setValue] = useState(initialValue);
  const [prevInitial, setPrevInitial] = useState(initialValue);
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionPayload | null>(null);

  if (initialValue !== prevInitial) {
    setPrevInitial(initialValue);
    setValue(initialValue);
  }

  function navigateSearch(queryText: string, replace = false) {
    const params = new URLSearchParams();
    const query = queryText.trim();
    if (query) params.set("search", query);
    if (category && category !== "all") params.set("category", category);
    const queryString = params.toString();
    const href = queryString ? `/shop?${queryString}` : "/shop";
    setOpen(false);
    if (replace) router.replace(href);
    else router.push(href);
  }

  // Debounced autocomplete suggestions
  useEffect(() => {
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setSuggestions(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      customerApi<SuggestionPayload>(`/api/discovery/suggest?q=${encodeURIComponent(trimmed)}`)
        .then((res) => {
          if (!cancelled) setSuggestions(res);
        })
        .catch(() => {
          if (!cancelled) setSuggestions(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value]);

  // Debounced live navigation on shop page
  useEffect(() => {
    if (value === initialValue) return;
    const timer = window.setTimeout(() => {
      navigateSearch(value, true);
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, initialValue, router, value]);

  const hasSuggestions = Boolean(
    suggestions &&
      (suggestions.products.length > 0 ||
        suggestions.categories.length > 0 ||
        suggestions.terms.length > 0)
  );

  return (
    <div className={`mgk-header-search relative ${className}`}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          navigateSearch(value, false);
        }}
      >
        <input
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
          onChange={(event) => {
            setValue(event.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          aria-label="Search products"
          className="mgk-input mgk-search-input"
        />
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-charcoal-400" />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                setValue("");
                setSuggestions(null);
                navigateSearch("", true);
              }}
              aria-label="Clear search"
              className="mgk-voice-btn"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <VoiceSearchButton
            label="Search jewellery by voice"
            onTranscript={(transcript) => {
              setValue(transcript);
              navigateSearch(transcript, false);
            }}
          />
        </div>
      </form>

      {open && hasSuggestions && suggestions && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-xl border border-charcoal-100 bg-white shadow-xl p-3 space-y-3 text-left max-h-[65vh] overflow-y-auto">
          {suggestions.categories.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-400 mb-1.5">
                Categories
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.categories.map((cat) => (
                  <Link
                    key={cat.slug}
                    href={`/category/${cat.slug}`}
                    className="rounded-full bg-gold-50 text-gold-800 border border-gold-200 px-3 py-1 text-xs font-medium hover:bg-gold-100"
                  >
                    {cat.name}
                  </Link>
                ))}
              </div>
            </div>
          )}

          {suggestions.products.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-400 mb-1.5">
                Products
              </p>
              <div className="space-y-1">
                {suggestions.products.map((prod) => (
                  <Link
                    key={prod.id}
                    href={`/product/${prod.slug}`}
                    className="flex items-center gap-2.5 rounded-lg p-1.5 hover:bg-cream-50"
                    onClick={() => {
                      void customerApi("/api/discovery/click", {
                        method: "POST",
                        body: JSON.stringify({ query: value, productId: prod.id }),
                      }).catch(() => null);
                    }}
                  >
                    {prod.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={prod.image} alt="" className="w-9 h-9 rounded-md object-cover shrink-0 border border-charcoal-100" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-charcoal-900 truncate">{prod.name}</p>
                      <p className="text-[11px] text-charcoal-500 truncate">{prod.categoryName || "Jewellery"}</p>
                    </div>
                    <span className="text-xs font-semibold text-gold-700 shrink-0">{formatPrice(prod.price)}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {suggestions.terms.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-charcoal-400 mb-1.5">
                Related Terms
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.terms.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      setValue(term);
                      navigateSearch(term, false);
                    }}
                    className="rounded-md bg-charcoal-50 px-2 py-1 text-xs text-charcoal-700 hover:bg-charcoal-100"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
