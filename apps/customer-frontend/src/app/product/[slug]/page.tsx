"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Heart,
  ShoppingBag,
  Star,
  Truck,
  ShieldCheck,
  RotateCcw,
  ChevronRight,
  Minus,
  Plus,
  Play,
} from "lucide-react";
import { formatPrice, calcDiscount, optimizeProductImage } from "@/lib/utils";
import MGKProductCard from "@/components/product/MGKProductCard";
import { ProductDetailSkeleton } from "@/components/ui/MGKSkeletons";
import DeliveryCheckWidget from "@/components/shipping/DeliveryCheckWidget";
import { customerApi } from "@/lib/api";
import { addToCart, toggleWishlist } from "@/lib/commerce-client";
import type { Product } from "@/types";

/** Check if a URL points to a video file */
function isVideoUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.endsWith(".mp4") ||
    lower.endsWith(".webm") ||
    lower.endsWith(".mov") ||
    lower.endsWith(".ogg") ||
    lower.includes("video")
  );
}

type GalleryItem = {
  url: string;
  type: "image" | "video";
};

export default function ProductDetailPage() {
  const params = useParams();
  const slug = String(params.slug || "");
  const [product, setProduct] = useState<Product | null>(null);
  const [related, setRelated] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedImage, setSelectedImage] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [activeTab, setActiveTab] = useState<"description" | "details">("description");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<"cart" | "wish" | null>(null);
  const actionInFlight = useRef(false);
  const [loadedImageUrl, setLoadedImageUrl] = useState<string | null>(null);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError("");
      try {
        const p = await customerApi<Product>(`/api/products/slug/${slug}`);
        if (!p?.id) {
          if (!cancelled) setLoadError("This product is no longer available.");
          return;
        }
        if (!cancelled) setProduct(p);
        try {
          const list = await customerApi<{ data: Product[] }>(
            `/api/products?pageSize=4&sortBy=popular`
          );
          if (!cancelled) {
            setRelated((list.data || []).filter((x) => x.slug !== slug).slice(0, 4));
          }
        } catch (error) {
          console.error("Could not load related products:", error);
          if (!cancelled) setRelated([]);
        }
      } catch (error) {
        console.error("Could not load product details:", error);
        if (!cancelled) setLoadError("Product details could not be loaded. Please try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (slug) load();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (loading) {
    return <ProductDetailSkeleton />;
  }

  if (!product) {
    return (
      <div className="mgk-container py-20 text-center">
        <p className="mb-4" role="status">{loadError || "Product not found."}</p>
        <Link href="/shop" className="mgk-btn mgk-btn-primary">
          Back to shop
        </Link>
      </div>
    );
  }

  // Build gallery from product_images (preferred) or fallback to cloudinary_image
  // Deduplicate by URL to avoid showing the same image twice
  const seenUrls = new Set<string>();
  const galleryItems: GalleryItem[] = [];

  if (product.images && product.images.length > 0) {
    // Use product_images table — sorted by sort_order
    const sorted = [...product.images].sort((a, b) => a.sort_order - b.sort_order);
    for (const img of sorted) {
      if (!seenUrls.has(img.image_url)) {
        seenUrls.add(img.image_url);
        galleryItems.push({
          url: img.image_url,
          type: img.media_type || (isVideoUrl(img.image_url) ? "video" : "image"),
        });
      }
    }
  }

  // If product_images is empty, fall back to cloudinary_image
  if (galleryItems.length === 0 && product.cloudinary_image) {
    galleryItems.push({
      url: product.cloudinary_image,
      type: isVideoUrl(product.cloudinary_image) ? "video" : "image",
    });
  }

  // Fallback placeholder
  if (galleryItems.length === 0) {
    galleryItems.push({ url: "/product-placeholder.svg", type: "image" });
  }

  const discount = product.original_price
    ? calcDiscount(product.original_price, product.price)
    : 0;

  async function onAddCart() {
    if (actionInFlight.current || product!.stock_quantity <= 0) return;
    actionInFlight.current = true;
    setBusy("cart");
    setStatus("");
    try {
      await addToCart(product!.id, quantity);
      setStatus("Added to cart.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not add this item to your cart.");
    } finally {
      actionInFlight.current = false;
      setBusy(null);
    }
  }

  async function onWish() {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy("wish");
    setStatus("");
    try {
      const res = await toggleWishlist(product!.id);
      setStatus(res.added ? "Added to wishlist." : "Removed from wishlist.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not update your wishlist.");
    } finally {
      actionInFlight.current = false;
      setBusy(null);
    }
  }

  const currentItem = galleryItems[selectedImage] || galleryItems[0];

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-charcoal-50 border-b border-charcoal-100">
        <div className="mgk-container py-3">
          <nav className="flex items-center gap-2 text-sm text-charcoal-500 flex-wrap">
            <Link href="/" className="hover:text-gold-600">Home</Link>
            <ChevronRight className="w-3.5 h-3.5" />
            <Link href="/shop" className="hover:text-gold-600">Shop</Link>
            {product.category && (
              <>
                <ChevronRight className="w-3.5 h-3.5" />
                <Link href={`/category/${product.category.slug}`} className="hover:text-gold-600">
                  {product.category.name}
                </Link>
              </>
            )}
            <ChevronRight className="w-3.5 h-3.5" />
            <span className="text-charcoal-800 line-clamp-1">{product.name}</span>
          </nav>
        </div>
      </div>

      <div className="mgk-container py-8 md:py-12">
        <div className="grid lg:grid-cols-2 gap-10">
          <div>
            {/* Main media viewer */}
            <div className="relative aspect-square rounded-2xl overflow-hidden bg-cream-100 mb-4">
              {currentItem.type === "video" ? (
                <video
                  key={currentItem.url}
                  src={currentItem.url}
                  controls
                  className="w-full h-full object-contain bg-black"
                  playsInline
                  preload="metadata"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    failedImageUrl === currentItem.url
                      ? "/product-placeholder.svg"
                      : optimizeProductImage(currentItem.url, 1200)
                  }
                  alt={product.name}
                  className="w-full h-full object-cover"
                  onLoad={() => setLoadedImageUrl(currentItem.url)}
                  onError={() => {
                    setLoadedImageUrl(currentItem.url);
                    setFailedImageUrl(currentItem.url);
                  }}
                />
              )}
              {currentItem.type === "image" && loadedImageUrl !== currentItem.url && (
                <div className="mgk-image-loading" aria-hidden="true">
                  <span />
                </div>
              )}
            </div>

            {/* Thumbnail strip */}
            {galleryItems.length > 1 && (
              <div className="flex gap-2 overflow-x-auto">
                {galleryItems.map((item, i) => (
                  <button
                    key={item.url + i}
                    type="button"
                    onClick={() => setSelectedImage(i)}
                    className={`w-20 h-20 rounded-xl overflow-hidden border-2 flex-shrink-0 relative ${
                      selectedImage === i ? "border-gold-500" : "border-transparent"
                    }`}
                  >
                    {item.type === "video" ? (
                      <div className="w-full h-full bg-charcoal-100 flex items-center justify-center">
                        <Play className="w-6 h-6 text-charcoal-500" />
                      </div>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={optimizeProductImage(item.url, 200)} alt="" className="w-full h-full object-cover" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            {product.category && (
              <p className="text-xs uppercase tracking-wider text-gold-600 font-semibold mb-2">
                {product.category.name}
              </p>
            )}
            <h1
              className="text-3xl md:text-4xl font-bold text-charcoal-900 mb-3"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {product.name}
            </h1>
            <p className="text-sm text-charcoal-500 mb-4">SKU: {product.sku}</p>

            <div className="flex items-center gap-3 mb-4">
              <span className="mgk-price text-3xl">{formatPrice(product.price)}</span>
              {product.original_price && product.original_price > product.price && (
                <>
                  <span className="mgk-price-original text-lg">
                    {formatPrice(product.original_price)}
                  </span>
                  <span className="mgk-badge mgk-badge-sale">{discount}% Off</span>
                </>
              )}
            </div>

            {product.review_count > 0 && (
              <div className="flex items-center gap-2 mb-6 text-sm text-charcoal-500">
                <Star className="w-4 h-4 text-gold-400 fill-current" />
                {product.rating} ({product.review_count} reviews)
              </div>
            )}

            <p className="text-charcoal-600 mb-6 leading-relaxed">
              {product.short_description || product.description}
            </p>

            <div className="flex items-center gap-4 mb-6">
              <div className="flex items-center border border-charcoal-200 rounded-xl">
                <button
                  type="button"
                  className="p-3"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-10 text-center font-semibold">{quantity}</span>
                <button
                  type="button"
                  className="p-3"
                  onClick={() =>
                    setQuantity((q) => Math.min(product.stock_quantity || 99, q + 1))
                  }
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                className="mgk-btn mgk-btn-primary flex-1"
                disabled={busy !== null || product.stock_quantity <= 0}
                onClick={onAddCart}
              >
                <ShoppingBag className="w-4 h-4" />
                {product.stock_quantity <= 0
                  ? "Out of Stock"
                  : busy === "cart"
                    ? "Adding…"
                    : "Add to Cart"}
              </button>
              <button
                type="button"
                className="mgk-btn mgk-btn-icon border border-charcoal-200"
                disabled={busy !== null}
                onClick={onWish}
                aria-label={busy === "wish" ? "Updating wishlist" : "Add to wishlist"}
              >
                <Heart className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-gold-700 mb-4" aria-live="polite" role="status">{status}</p>

            {(product.amazon_url || product.flipkart_url) && (
              <div className="flex flex-wrap gap-3 mb-8">
                {product.amazon_url && (
                  <a
                    href={product.amazon_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mgk-btn amazon-glow border border-[#f59e0b] text-[#b45309] hover:bg-[#fff7ed]"
                  >
                    Buy on Amazon
                  </a>
                )}

                {product.flipkart_url && (
                  <a
                    href={product.flipkart_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mgk-btn flipkart-glow border border-[#2874f0] text-[#1d4ed8] hover:bg-[#eff6ff]"
                  >
                    Buy on Flipkart
                  </a>
                )}
              </div>
            )}

            <DeliveryCheckWidget />

            <div className="grid grid-cols-3 gap-3 mb-8">
              {[
                { icon: Truck, label: "Free ship ₹999+" },
                { icon: ShieldCheck, label: "Quality assured" },
                { icon: RotateCcw, label: "7-day returns" },
              ].map((b) => (
                <div
                  key={b.label}
                  className="rounded-xl bg-cream-50 border border-charcoal-100 p-3 text-center"
                >
                  <b.icon className="w-4 h-4 text-gold-600 mx-auto mb-1" />
                  <p className="text-[0.7rem] text-charcoal-600">{b.label}</p>
                </div>
              ))}
            </div>

            <div className="border-b border-charcoal-100 flex gap-4 mb-4">
              {(["description", "details"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`pb-3 text-sm font-semibold capitalize ${activeTab === tab
                      ? "text-gold-700 border-b-2 border-gold-500"
                      : "text-charcoal-400"
                    }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            {activeTab === "description" ? (
              <p className="text-sm text-charcoal-600 whitespace-pre-line leading-relaxed">
                {product.description || "No description available."}
              </p>
            ) : (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {[
                  ["Material", product.material],
                  ["Weight", product.weight],
                  ["Dimensions", product.dimensions],
                  ["Finish", product.finish],
                  ["Stock", String(product.stock_quantity)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-charcoal-50 p-3">
                    <dt className="text-charcoal-400 text-xs mb-1">{k}</dt>
                    <dd className="font-medium text-charcoal-800">{v || "—"}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>

        {related.length > 0 && (
          <div className="mt-16">
            <h2
              className="text-2xl font-bold mb-6"
              style={{ fontFamily: "var(--font-display)" }}
            >
              You may also like
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
              {related.map((p) => (
                <MGKProductCard key={p.id} product={p} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
