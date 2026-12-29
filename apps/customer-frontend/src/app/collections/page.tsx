import Link from "next/link";
import { customerApiServer } from "@/lib/api";
import type { Collection } from "@/types";

export const metadata = {
  title: "Collections",
  description: "Curated MGK Gold Covering jewellery collections",
};

async function getCollections(): Promise<{ data: Collection[]; error: string | null }> {
  try {
    const res = await customerApiServer<{ data: Collection[] }>("/api/collections");
    if (Array.isArray(res?.data)) return { data: res.data, error: null };
    throw new Error("The collections service returned an invalid response.");
  } catch (error) {
    console.error("Could not load collections from the customer API:", error);
    return {
      data: [],
      error: error instanceof Error ? error.message : "Collections are unavailable.",
    };
  }
}

export default async function CollectionsPage() {
  const { data, error } = await getCollections();

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-charcoal-900 text-white py-12">
        <div className="mgk-container text-center">
          <h1
            className="text-3xl md:text-4xl font-bold mb-2"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Collections
          </h1>
          <p className="text-charcoal-400">Curated looks for bridal, daily, and festive wear</p>
        </div>
      </div>

      <div className="mgk-container py-12">
        {error ? (
          <p className="py-16 text-center text-burgundy-700" role="status">
            Collections could not be loaded. Please try again later.
          </p>
        ) : data.length === 0 ? (
          <p className="py-16 text-center text-charcoal-500">
            No collections are available right now.
          </p>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {data.map((c) => (
              <Link
                key={c.id}
                href={`/collections/${c.slug}`}
                className="group relative overflow-hidden rounded-3xl aspect-[4/5] bg-cream-200"
              >
                {c.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.image_url}
                    alt={c.name}
                    className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                  />
                ) : (
                  <div className="absolute inset-0 bg-gradient-to-br from-gold-100 to-charcoal-200" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-6 text-white">
                  <h2
                    className="text-2xl font-bold mb-1"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {c.name}
                  </h2>
                  {c.description && (
                    <p className="text-sm text-white/75 line-clamp-2">{c.description}</p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
