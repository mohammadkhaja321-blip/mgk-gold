import Link from "next/link";
import MGKProductCard from "@/components/product/MGKProductCard";
import { fetchCategoryBySlug, fetchProducts } from "@/lib/catalog";

type Params = Promise<{ slug: string }>;

export default async function CategoryPage({ params }: { params: Params }) {
  const { slug } = await params;
  const { category } = await fetchCategoryBySlug(slug);

  if (!category) {
    return (
      <div className="mgk-container py-20 text-center">
        <h1 className="text-2xl font-bold mb-4">Category not found</h1>
        <Link href="/shop" className="mgk-btn mgk-btn-primary">
          Browse shop
        </Link>
      </div>
    );
  }

  const products = await fetchProducts({
    category: category.id,
    pageSize: 24,
    sortBy: "popular",
  });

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
          <p className="text-sm text-charcoal-400 mt-3">{products.total} products</p>
        </div>
      </div>

      <div className="mgk-container py-10">
        {products.data.length === 0 ? (
          <p className="text-center text-charcoal-500 py-16">
            No products in this category yet. Add some from the admin panel.
          </p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6">
            {products.data.map((product) => (
              <MGKProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
