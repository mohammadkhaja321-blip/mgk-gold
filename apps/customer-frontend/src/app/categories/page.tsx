import Link from "next/link";
import MGKCategoryImage from "@/components/product/MGKCategoryImage";
import { fetchCategories } from "@/lib/catalog";

export const metadata = {
  title: "Categories",
  description: "Browse MGK Gold Covering jewellery by category",
};

export default async function CategoriesPage() {
  const { data: categories, source } = await fetchCategories();

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-charcoal-900 text-white py-12">
        <div className="mgk-container text-center">
          <h1
            className="text-3xl md:text-4xl font-bold mb-2"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Shop by Category
          </h1>
          <p className="text-charcoal-400">Find the perfect piece for every occasion</p>
        </div>
      </div>

      {source === "unavailable" ? (
        <p className="mgk-container py-16 text-center text-burgundy-700" role="status">
          Categories could not be loaded. Please try again later.
        </p>
      ) : categories.length === 0 ? (
        <p className="mgk-container py-16 text-center text-charcoal-500">
          No categories are available right now.
        </p>
      ) : (
        <div className="mgk-container py-12">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 md:gap-6">
            {categories.map((cat) => (
              <Link
                key={cat.id}
                href={`/category/${cat.slug}`}
                className="group relative overflow-hidden rounded-2xl aspect-[4/5] bg-cream-200"
              >
                <div className="absolute inset-0 bg-gradient-to-br from-gold-100 to-charcoal-200" />
                <MGKCategoryImage
                  src={cat.image_url}
                  fallbackSrc={cat.fallback_image_url}
                  alt={cat.name}
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-5 text-white">
                  <h2
                    className="text-lg md:text-xl font-bold"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {cat.name}
                  </h2>
                  {cat.description && (
                    <p className="text-xs text-white/70 mt-1 line-clamp-2">{cat.description}</p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
