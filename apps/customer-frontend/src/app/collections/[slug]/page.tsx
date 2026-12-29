import Link from "next/link";
import MGKProductCard from "@/components/product/MGKProductCard";
import { customerApiServer } from "@/lib/api";
import type { Collection, Product } from "@/types";

type Params = Promise<{ slug: string }>;

type CollectionDetail = Collection & { products?: Product[] };

async function getCollection(slug: string): Promise<{
  collection: CollectionDetail | null;
  error: string | null;
}> {
  try {
    const collection = await customerApiServer<CollectionDetail>(`/api/collections/${slug}`);
    return { collection: collection?.id ? collection : null, error: null };
  } catch (error) {
    console.error("Could not load collection from the customer API:", error);
    return {
      collection: null,
      error: error instanceof Error ? error.message : "Collections are unavailable.",
    };
  }
}

export default async function CollectionDetailPage({ params }: { params: Params }) {
  const { slug } = await params;
  const { collection, error } = await getCollection(slug);
  if (!collection) {
    return (
      <div className="mgk-container py-20 text-center">
        <p className="mb-4 text-charcoal-600" role="status">
          {error ? "This collection could not be loaded." : "This collection is not available."}
        </p>
        <Link href="/collections" className="mgk-btn mgk-btn-primary">
          Browse collections
        </Link>
      </div>
    );
  }

  const products = collection.products || [];

  return (
    <div className="min-h-screen bg-background">
      <div className="relative overflow-hidden bg-charcoal-900 text-white">
        {collection.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={collection.image_url}
            alt=""
            className="absolute inset-0 w-full h-full object-cover opacity-30"
          />
        )}
        <div className="mgk-container relative py-16 md:py-20">
          <p className="text-gold-300 text-sm mb-2">
            <Link href="/collections" className="hover:underline">
              Collections
            </Link>{" "}
            / {collection.name}
          </p>
          <h1
            className="text-3xl md:text-5xl font-bold mb-3"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {collection.name}
          </h1>
          {collection.description && (
            <p className="text-charcoal-200 max-w-2xl text-lg">{collection.description}</p>
          )}
        </div>
      </div>

      <div className="mgk-container py-10">
        {products.length === 0 ? (
          <p className="text-center text-charcoal-500 py-16">
            No products in this collection yet. Add some from the admin panel.
          </p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6">
            {products.map((product) => (
              <MGKProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
