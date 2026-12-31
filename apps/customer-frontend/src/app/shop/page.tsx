import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import MGKProductCard from "@/components/product/MGKProductCard";
import ShopSortSelect from "@/components/shop/ShopSortSelect";
import LiveSearch from "@/components/shop/LiveSearch";
import DiscoveryLoadMore from "@/components/shop/DiscoveryLoadMore";
import { fetchCategories, fetchProducts } from "@/lib/catalog";
import { customerApiServer } from "@/lib/api";
import type { Product } from "@/types";

export const metadata: Metadata = {
  title: "Shop All jewellery",
  description:
    "Browse premium gold covering jewellery. Search in English, Telugu, Hindi, Hinglish or Tinglish. Free shipping on orders above ₹999.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type DiscoverySearchResult = {
  query: string;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  bestMatches: Product[];
  relatedProducts: Product[];
  similarProducts: Product[];
  exploreMore: Product[];
};

function first(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

export default async function ShopPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const search = first(sp.search) || "";
  const categorySlug = first(sp.category) || "all";
  const strictCategory = first(sp.strict) === "true";
  const sortBy = first(sp.sortBy) || "popular";
  const page = Number(first(sp.page) || "1") || 1;
  const featured = first(sp.featured) === "true";
  const bestseller = first(sp.bestseller) === "true";
  const newArrival = first(sp.new) === "true";
  const festival = first(sp.festival) === "true";

  const { data: categories } = await fetchCategories();
  const selectedCategory =
    categorySlug !== "all"
      ? categories.find((c) => c.slug === categorySlug || c.id === categorySlug)
      : undefined;

  let discovery: DiscoverySearchResult | null = null;
  if (search.trim().length > 0) {
    try {
      const qs = new URLSearchParams({
        q: search.trim(),
        page: String(page),
        pageSize: "12",
        ...(selectedCategory && strictCategory ? { category: selectedCategory.slug, strict: "true" } : {}),
      });
      discovery = await customerApiServer<DiscoverySearchResult>(`/api/discovery/search?${qs.toString()}`);
    } catch {
      discovery = null;
    }
  }

  const result = discovery
    ? null
    : await fetchProducts({
        category: selectedCategory?.id,
        sortBy,
        page,
        pageSize: 12,
        featured: featured || undefined,
        bestseller: bestseller || undefined,
        newArrival: newArrival || undefined,
        festival: festival || undefined,
      });

  const categoryFilters = [
    { label: "All", slug: "all" },
    ...categories.map((c) => ({ label: c.name, slug: c.slug })),
  ];

  function hrefFor(overrides: Record<string, string | undefined>) {
    const params = new URLSearchParams();
    const next = {
      search: search || undefined,
      category: categorySlug !== "all" ? categorySlug : undefined,
      strict: strictCategory ? "true" : undefined,
      sortBy: sortBy !== "popular" ? sortBy : undefined,
      page: page > 1 ? String(page) : undefined,
      featured: featured ? "true" : undefined,
      bestseller: bestseller ? "true" : undefined,
      new: newArrival ? "true" : undefined,
      festival: festival ? "true" : undefined,
      ...overrides,
    };
    Object.entries(next).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    const qs = params.toString();
    return qs ? `/shop?${qs}` : "/shop";
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-charcoal-900 text-white py-12">
        <div className="mgk-container text-center">
          <h1
            className="text-3xl md:text-4xl font-bold mb-2"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {search ? `Search: "${search}"` : "Shop All jewellery"}
          </h1>
          <p className="text-charcoal-400">
            Search in English, Telugu (జుంకాలు), Hindi (झुमका), Hinglish &amp; Tinglish
          </p>
        </div>
      </div>

      <div className="mgk-container py-8">
        <div className="flex flex-col lg:flex-row gap-8">
          <details className="shop-mobile-filters lg:hidden">
            <summary className="flex min-h-12 cursor-pointer items-center justify-between px-4 py-3 text-sm font-semibold text-charcoal-800">
              <span>Search and filters</span>
              <span className="text-gold-700">{categorySlug === "all" ? "All jewellery" : categorySlug}</span>
            </summary>
            <div className="space-y-4 border-t border-[#E7DCCB] px-4 pb-4 pt-4">
              <div className="space-y-3">
                <label className="mgk-label" htmlFor="mobile-search">Search products</label>
                <LiveSearch
                  initialValue={search}
                  category={categorySlug}
                  placeholder="Search jhumka, జుంకాలు, झुमका…"
                />
                <form action="/shop" method="get" className="space-y-3">
                  <label className="mgk-label" htmlFor="mobile-category">Strict category filter</label>
                  <select id="mobile-category" name="category" defaultValue={categorySlug} className="mgk-input">
                    {categoryFilters.map((cat) => (
                      <option key={cat.slug} value={cat.slug}>{cat.label}</option>
                    ))}
                  </select>
                  <input type="hidden" name="strict" value="true" />
                  {search && <input type="hidden" name="search" value={search} />}
                  <button type="submit" className="mgk-btn mgk-btn-primary w-full">Apply filter</button>
                </form>
              </div>
            </div>
          </details>

          <aside className="hidden lg:block lg:w-64 flex-shrink-0">
            <div className="sticky top-24 space-y-6">
              <div>
                <label className="mgk-label mb-3">Categories</label>
                <div className="space-y-1">
                  {categoryFilters.map((cat) => (
                    <Link
                      key={cat.slug}
                      href={
                        cat.slug === "all"
                          ? "/shop"
                          : strictCategory
                            ? hrefFor({ category: cat.slug, strict: "true", page: undefined })
                            : `/category/${cat.slug}`
                      }
                      className={`block w-full text-left px-3 py-2 text-sm rounded-lg transition-colors ${
                        cat.slug === categorySlug
                          ? "bg-gold-50 text-gold-700 font-medium"
                          : "text-charcoal-600 hover:bg-charcoal-50"
                      }`}
                      style={{ fontFamily: "var(--font-heading)" }}
                    >
                      {cat.label}
                    </Link>
                  ))}
                </div>
                {strictCategory && selectedCategory && (
                  <Link href="/shop" className="block text-xs font-semibold text-gold-700 mt-3 hover:underline">
                    Clear strict filter (Show all products)
                  </Link>
                )}
              </div>
            </div>
          </aside>

          <div className="flex-1 space-y-12">
            {discovery ? (
              <>
                <div className="flex items-center justify-between pb-4 border-b border-charcoal-100 gap-3 flex-wrap">
                  <p className="text-sm text-charcoal-500">
                    Found <span className="font-semibold text-charcoal-800">{discovery.total}</span> best match(es) across all categories
                  </p>
                  {strictCategory && (
                    <Link href={`/shop?search=${encodeURIComponent(search)}`} className="text-xs font-semibold text-gold-700 hover:underline">
                      Search all categories →
                    </Link>
                  )}
                </div>

                <section>
                  <h2 className="text-xl font-bold mb-4" style={{ fontFamily: "var(--font-display)" }}>
                    Best Matches
                  </h2>
                  {discovery.bestMatches.length === 0 ? (
                    <p className="text-sm text-charcoal-500 py-8">
                      No exact matches found for &ldquo;{search}&rdquo;. Try checking related or similar designs below.
                    </p>
                  ) : (
                    <DiscoveryLoadMore
                      initialProducts={discovery.bestMatches}
                      endpoint={`/api/discovery/search?q=${encodeURIComponent(search)}${strictCategory && selectedCategory ? `&category=${selectedCategory.slug}&strict=true` : ""}`}
                      sectionKey="bestMatches"
                      total={discovery.total}
                      pageSize={12}
                    />
                  )}
                </section>

                {discovery.relatedProducts.length > 0 && (
                  <section className="border-t border-charcoal-100 pt-8">
                    <h2 className="text-xl font-bold mb-4" style={{ fontFamily: "var(--font-display)" }}>
                      Related Products
                    </h2>
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-6 lg:grid-cols-4">
                      {discovery.relatedProducts.map((p) => (
                        <MGKProductCard key={p.id} product={p} />
                      ))}
                    </div>
                  </section>
                )}

                {discovery.similarProducts.length > 0 && (
                  <section className="border-t border-charcoal-100 pt-8">
                    <h2 className="text-xl font-bold mb-4" style={{ fontFamily: "var(--font-display)" }}>
                      Similar Products You May Like
                    </h2>
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-6 lg:grid-cols-4">
                      {discovery.similarProducts.map((p) => (
                        <MGKProductCard key={p.id} product={p} />
                      ))}
                    </div>
                  </section>
                )}

                {discovery.exploreMore.length > 0 && (
                  <section className="border-t border-charcoal-100 pt-8">
                    <h2 className="text-xl font-bold mb-4" style={{ fontFamily: "var(--font-display)" }}>
                      Explore More Products
                    </h2>
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-6 lg:grid-cols-4">
                      {discovery.exploreMore.map((p) => (
                        <MGKProductCard key={p.id} product={p} />
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : result ? (
              <div>
                <div className="flex items-center justify-between mb-6 pb-4 border-b border-charcoal-100 gap-3 flex-wrap">
                  <p className="text-sm text-charcoal-500">
                    Showing <span className="font-semibold text-charcoal-800">{result.total}</span> products
                  </p>
                  <Suspense fallback={null}>
                    <ShopSortSelect current={sortBy} />
                  </Suspense>
                </div>

                {result.source === "unavailable" ? (
                  <p className="py-16 text-center text-burgundy-700" role="status">
                    The catalogue could not be loaded. Please try again later.
                  </p>
                ) : result.data.length === 0 ? (
                  <div className="text-center py-20 text-charcoal-500">
                    No products found. Try a different search or adjust your filters.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-6 lg:grid-cols-4">
                    {result.data.map((product, index) => (
                      <MGKProductCard key={product.id} product={product} priority={index < 4} />
                    ))}
                  </div>
                )}

                {result.totalPages > 1 && (
                  <div className="flex items-center justify-center gap-2 mt-10">
                    {Array.from({ length: result.totalPages }, (_, i) => i + 1).map((p) => (
                      <Link
                        key={p}
                        href={hrefFor({ page: p === 1 ? undefined : String(p) })}
                        className={`w-10 h-10 rounded-lg text-sm font-medium flex items-center justify-center transition-colors ${
                          p === result.page
                            ? "bg-gold-500 text-white"
                            : "bg-charcoal-50 text-charcoal-600 hover:bg-gold-50 hover:text-gold-700"
                        }`}
                        style={{ fontFamily: "var(--font-heading)" }}
                      >
                        {p}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
