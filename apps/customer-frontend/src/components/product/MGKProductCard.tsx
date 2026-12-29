"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Heart, Minus, Plus, ShoppingBag } from "lucide-react";
import { formatPrice, calcDiscount, cn, optimizeProductImage } from "@/lib/utils";
import {
  CART_CHANGED_EVENT,
  addToCart,
  fetchCartItemsByProduct,
  fetchWishlistProductIds,
  getCachedCartItemsByProduct,
  setCartProductQty,
  toggleWishlist,
  type CartProductEntry,
} from "@/lib/commerce-client";
import { getToken } from "@/lib/api";
import type { Product } from "@/types";

interface MGKProductCardProps {
  product: Product;
  className?: string;
  priority?: boolean;
}

export default function MGKProductCard({
  product,
  className,
  priority = false,
}: MGKProductCardProps) {
  const discount = product.original_price
    ? calcDiscount(product.original_price, product.price)
    : 0;
  const rawImageUrl =
    product.cloudinary_image || product.images?.[0]?.image_url || "/product-placeholder.svg";
  const imageUrl = optimizeProductImage(rawImageUrl, 600);
  const [imageSrc, setImageSrc] = useState(imageUrl);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [busy, setBusy] = useState<"wish" | null>(null);
  const [message, setMessage] = useState("");
  const [isWishlisted, setIsWishlisted] = useState(false);
  const [cartEntry, setCartEntry] = useState<CartProductEntry | null>(() => {
    const cached = getCachedCartItemsByProduct();
    return cached ? cached.get(product.id) ?? null : null;
  });
  const wishInFlight = useRef(false);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stock = Math.max(0, Number(product.stock_quantity ?? 0));
  const cartQty = cartEntry?.quantity ?? 0;
  const remainingStock = Math.max(0, stock - cartQty);
  const lowStockThreshold = product.low_stock_threshold ?? 5;
  const isOutOfStock = stock <= 0;
  const isStockLimitReached = stock > 0 && cartQty >= stock;
  const isUnavailable = isOutOfStock || isStockLimitReached;
  const isLowStock = !isUnavailable && remainingStock <= lowStockThreshold;

  useEffect(
    () => () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    },
    []
  );

  useEffect(() => {
    if (!getToken()) return;
    let active = true;
    fetchWishlistProductIds()
      .then((productIds) => {
        if (active) setIsWishlisted(productIds.has(product.id));
      })
      .catch((error: unknown) => {
        console.error("Could not load wishlist state:", error);
      });
    return () => {
      active = false;
    };
  }, [product.id]);

  useEffect(() => {
    let active = true;
    const syncCartFromCache = () => {
      if (!getToken()) {
        if (active) setCartEntry(null);
        return;
      }
      const cached = getCachedCartItemsByProduct();
      if (cached) {
        if (active) setCartEntry(cached.get(product.id) ?? null);
        return;
      }
      fetchCartItemsByProduct()
        .then((items) => {
          if (active) setCartEntry(items.get(product.id) ?? null);
        })
        .catch((error: unknown) => {
          console.error("Could not load cart state:", error);
        });
    };
    const syncCartOnFocus = () => {
      if (!getToken()) {
        if (active) setCartEntry(null);
        return;
      }
      fetchCartItemsByProduct()
        .then((items) => {
          if (active) setCartEntry(items.get(product.id) ?? null);
        })
        .catch((error: unknown) => {
          console.error("Could not load cart state:", error);
        });
    };
    syncCartFromCache();
    window.addEventListener(CART_CHANGED_EVENT, syncCartFromCache);
    window.addEventListener("focus", syncCartOnFocus);
    return () => {
      active = false;
      window.removeEventListener(CART_CHANGED_EVENT, syncCartFromCache);
      window.removeEventListener("focus", syncCartOnFocus);
    };
  }, [product.id]);

  function showMessage(nextMessage: string) {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    setMessage(nextMessage);
    feedbackTimer.current = setTimeout(() => setMessage(""), 3500);
  }

  function handleAddCart(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (isUnavailable) return;
    if (!getToken()) {
      void addToCart(product.id, 1).catch((err) => {
        showMessage(err instanceof Error ? err.message : "Please sign in to add items to cart.");
      });
      return;
    }
    showMessage("Added to cart.");
    void addToCart(product.id, 1).catch((err) => {
      showMessage(err instanceof Error ? err.message : "Could not add this item to your cart.");
    });
  }

  function handleIncrement(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (isUnavailable) return;
    const nextQty = cartQty + 1;
    setMessage("");
    void setCartProductQty(product.id, nextQty, cartEntry?.itemId).catch((err) => {
      showMessage(err instanceof Error ? err.message : "Could not update cart quantity.");
    });
  }

  function handleDecrement(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (cartQty <= 0) return;
    const nextQty = Math.max(0, cartQty - 1);
    if (nextQty === 0) showMessage("Removed from cart.");
    else setMessage("");
    void setCartProductQty(product.id, nextQty, cartEntry?.itemId).catch((err) => {
      showMessage(err instanceof Error ? err.message : "Could not update cart quantity.");
    });
  }

  async function handleWish(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (wishInFlight.current) return;
    if (!getToken()) {
      try {
        await toggleWishlist(product.id);
      } catch (err) {
        showMessage(err instanceof Error ? err.message : "Please sign in to use wishlist.");
      }
      return;
    }
    const prevWishlisted = isWishlisted;
    const nextWishlisted = !prevWishlisted;
    wishInFlight.current = true;
    setBusy("wish");
    setIsWishlisted(nextWishlisted);
    showMessage(nextWishlisted ? "Added to wishlist." : "Removed from wishlist.");
    try {
      const res = await toggleWishlist(product.id);
      setIsWishlisted(res.added);
    } catch (err) {
      setIsWishlisted(prevWishlisted);
      showMessage(err instanceof Error ? err.message : "Could not update your wishlist.");
    } finally {
      wishInFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <div className={cn("mgk-product-card group", isUnavailable && "is-out-of-stock", className)}>
      <div className="mgk-product-image-wrap relative">
        <Link href={`/product/${product.slug}`} className="relative block w-full h-full">
          <Image
            src={imageSrc}
            alt={product.name}
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
            loading={priority ? "eager" : undefined}
            className="mgk-product-image"
            onLoad={() => setImageLoaded(true)}
            onError={() => {
              if (imageSrc !== "/product-placeholder.svg") {
                setImageSrc("/product-placeholder.svg");
              } else {
                setImageLoaded(true);
              }
            }}
          />
        </Link>
        {!imageLoaded && (
          <div className="mgk-image-loading" aria-hidden="true">
            <span />
          </div>
        )}

        {isUnavailable && (
          <div className="absolute inset-0 bg-white/60 flex items-center justify-center pointer-events-none z-10">
            <span className="mgk-badge bg-charcoal-800 text-white text-sm px-4 py-2">
              Out of Stock
            </span>
          </div>
        )}

        <div className="mgk-product-badge pointer-events-none">
          {product.is_new_arrival && <span className="mgk-badge mgk-badge-new">New</span>}
          {discount > 0 && <span className="mgk-badge mgk-badge-sale">{discount}% Off</span>}
          {product.is_bestseller && <span className="mgk-badge mgk-badge-gold">Bestseller</span>}
          {product.is_festival_special && (
            <span className="mgk-badge mgk-badge-burgundy">Festival</span>
          )}
        </div>
      </div>

      <div className="mgk-product-card-content">
        {product.category && (
          <p
            className="mgk-product-category"
            style={{ fontFamily: "var(--font-heading)" }}
          >
            {product.category.name}
          </p>
        )}

        <Link href={`/product/${product.slug}`}>
          <h3
            className="mgk-product-title"
            style={{ fontFamily: "var(--font-heading)" }}
          >
            {product.name}
          </h3>
        </Link>

        <div className="mgk-product-prices">
          <span className="mgk-price text-lg">{formatPrice(product.price)}</span>
          {product.original_price && product.original_price > product.price && (
            <>
              <span className="mgk-price-original">{formatPrice(product.original_price)}</span>
              <span className="mgk-price-discount">{discount}% off</span>
            </>
          )}
        </div>

        {product.review_count > 0 && (
          <div className="mgk-product-card-rating">
            <div className="flex items-center">
              {[...Array(5)].map((_, i) => (
                <svg
                  key={i}
                  className={cn(
                    "w-3.5 h-3.5",
                    i < Math.round(product.rating)
                      ? "text-gold-400 fill-current"
                      : "text-charcoal-200 fill-current"
                  )}
                  viewBox="0 0 20 20"
                >
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
              ))}
            </div>
            <span className="text-xs text-charcoal-400">({product.review_count})</span>
          </div>
        )}
        {product.material && (
          <p className="mgk-product-supporting">{product.material}</p>
        )}
        <p
          className={cn(
            "mgk-product-availability",
            isUnavailable
              ? "is-unavailable"
              : isLowStock
                ? "is-low-stock"
                : "is-available"
          )}
        >
          {isUnavailable
            ? "Out of stock"
            : isLowStock
              ? `Only ${remainingStock} left`
              : "In stock"}
        </p>
        <div className="mgk-product-actions">
          <button
            className={cn("mgk-btn mgk-product-wishlist", isWishlisted && "is-wishlisted")}
            aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
            aria-pressed={isWishlisted}
            type="button"
            disabled={busy === "wish"}
            onClick={handleWish}
          >
            <Heart className={`w-4 h-4 ${isWishlisted ? "fill-current text-burgundy-600" : ""}`} />
          </button>
          {cartQty > 0 ? (
            <div
              className={cn(
                "mgk-product-qty-stepper",
                isUnavailable && "is-limit-reached"
              )}
              role="group"
              aria-label={`Quantity in cart for ${product.name}`}
            >
              <button
                type="button"
                className="mgk-product-qty-btn"
                aria-label={cartQty === 1 ? "Remove from cart" : "Decrease quantity"}
                onClick={handleDecrement}
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="mgk-product-qty-value" aria-live="polite">
                {cartQty}
              </span>
              <button
                type="button"
                className="mgk-product-qty-btn"
                aria-label={isUnavailable ? "Stock limit reached" : "Increase quantity"}
                disabled={isUnavailable}
                onClick={handleIncrement}
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              className="mgk-btn mgk-btn-primary mgk-product-cart"
              type="button"
              aria-label={isOutOfStock ? "Out of stock" : "Add to cart"}
              disabled={isOutOfStock}
              onClick={handleAddCart}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>{isOutOfStock ? "Out of Stock" : "Add to Cart"}</span>
            </button>
          )}
        </div>
        <p className="mgk-product-feedback" aria-live="polite" role="status">{message}</p>
      </div>
    </div>
  );
}
