import type { Metadata } from "next";
import Link from "next/link";
import MGKProductCard from "@/components/product/MGKProductCard";
import DiscoveryLoadMore from "@/components/shop/DiscoveryLoadMore";
import { customerApiServer } from "@/lib/api";
import type { Category, Product } from "@/types";

type Params = Promise<{ slug: string }>;

type CategoryDiscoveryResponse = {
  category: Category & { seo_title?: string | null; seo_description?: string | null; banner_url?: string | null; product_count?: number };
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  categoryProducts: Product[];
  relatedProducts: Product[];
  similarProducts: Product[];
  exploreMore: Product[];
};

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const res = await customerApiServer<CategoryDiscoveryResponse>(`/api/discovery/category/${slug}?pageSize=1`);
    return {
      title: res.category.seo_title || res.category.name,
      description:
        res.category.seo_description ||
        res.category.description ||
        `Explore ${res.category.name} at MGK Gold Covering.`,
    };
  } catch {
    return { title: "Category | MGK Gold Covering" };
  }
}

export default async function CategoryPage({ params }: { params: Params }) {
  const { slug } = await params;
  let data: CategoryDiscoveryResponse | null = null;
  try {
    data = await customerApiServer<CategoryDiscoveryResponse>(
      `/api/discovery/category/${slug}?page=1&pageSize=12`
    );
  } catch {
    data = null;
  }

  if (!data?.category) {
    return (
      <div className="mgk-container py-20 text-center">
        <h1 className="text-2xl font-bold mb-4">Category not found</h1>
        <p className="text-charcoal-500 mb-6">
          This category may be temporarily unavailable or currently has no published products.
        </p>
        <Link href="/shop" className="mgk-btn mgk-btn-primary">
          Explore all jewellery
        </Link>
      </div>
    );
  }

  const { category, categoryProducts, relatedProducts, similarProducts, exploreMore, total } = data;

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-charcoal-900 text-white py-12">
        <div className="mgk-container">
          <p className="text-gold-300 text-sm mb-2">
            <Link href="/shop" className="hover:underline">
              Shop
            </Link>{" "}
            / {category.name}
          </p>
          <h1
            className="text-3xl md:text-4xl font-bold mb-2"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {category.name}
          </h1>
          {category.description && (
            <p className="text-charcoal-300 max-w-2xl">{category.description}</p>
          )}
          <p className="text-sm text-charcoal-400 mt-3">{total} products in {category.name}</p>
        </div>
      </div>

      <div className="mgk-container py-10 space-y-14">
        {/* SECTION 1 — Selected Category (prioritized first, NOT permanently locked) */}
        <section>
          {categoryProducts.length === 0 ? (
            <div className="text-center py-10 text-charcoal-500">
              No products in {category.name} right now. Explore matching designs below.
            </div>
          ) : (
            <DiscoveryLoadMore
              initialProducts={categoryProducts}
              endpoint={`/api/discovery/category/${slug}`}
              sectionKey="categoryProducts"
              total={total}
              pageSize={12}
            />
          )}
        </section>

        {/* SECTION 2 — Related Jewellery */}
        {relatedProducts.length > 0 && (
          <section className="border-t border-charcoal-100 pt-10">
            <h2 className="text-2xl font-bold mb-2" style={{ fontFamily: "var(--font-display)" }}>
              Related Jewellery
            </h2>
            <p className="text-sm text-charcoal-500 mb-6">
              Complementary designs paired with {category.name.toLowerCase()}
            </p>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
              {relatedProducts.map((product) => (
                <MGKProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        )}

        {/* SECTION 3 — Similar Products You May Like */}
        {similarProducts.length > 0 && (
          <section className="border-t border-charcoal-100 pt-10">
            <h2 className="text-2xl font-bold mb-6" style={{ fontFamily: "var(--font-display)" }}>
              You May Also Like
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
              {similarProducts.map((product) => (
                <MGKProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        )}

        {/* SECTION 4 — Explore More Products */}
        {exploreMore.length > 0 && (
          <section className="border-t border-charcoal-100 pt-10">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <h2 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
                Explore More Products
              </h2>
              <Link href="/shop" className="text-sm font-semibold text-gold-700 hover:underline">
                View full catalogue →
              </Link>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
              {exploreMore.map((product) => (
                <MGKProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
