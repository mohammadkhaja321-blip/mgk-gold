"use client";

import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import VoiceSearchButton from "./VoiceSearchButton";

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
  const [prevInitial, setPrevInitial] = useState(initialValue);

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
    if (replace) router.replace(href);
    else router.push(href);
  }

  useEffect(() => {
    if (value === initialValue) return;
    const timer = window.setTimeout(() => {
      navigateSearch(value, true);
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, initialValue, router, value]);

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
          onChange={(event) => setValue(event.target.value)}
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
    </div>
  );
}
