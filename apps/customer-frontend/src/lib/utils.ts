import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format price in Indian Rupees
 */
export function formatPrice(price: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price || 0);
}

export function formatPricePrecise(price: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price || 0);
}

/**
 * Calculate discount percentage
 */
export function calcDiscount(originalPrice: number, price: number): number {
  if (originalPrice <= 0) return 0;
  return Math.round(((originalPrice - price) / originalPrice) * 100);
}

/**
 * Generate slug from string
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Truncate text with ellipsis
 */
export function truncate(text: string, length: number): string {
  if (text.length <= length) return text;
  return text.slice(0, length).trim() + "...";
}

/**
 * Build an optimized Cloudinary URL with automatic format/quality and responsive sizing.
 * Accepts either a full `https://res.cloudinary.com/.../upload/...` URL or a bare `public_id`.
 * Non-Cloudinary URLs (e.g. Unsplash, local SVGs) are returned unchanged.
 */
export function cloudinaryUrl(
  urlOrPublicId: string,
  options: {
    width?: number;
    height?: number;
    quality?: string;
    format?: string;
    crop?: string;
  } = {}
): string {
  if (!urlOrPublicId) return "/product-placeholder.svg";

  const transforms: string[] = [];
  if (options.format !== undefined) transforms.push(`f_${options.format}`);
  else transforms.push("f_auto");
  if (options.quality !== undefined) transforms.push(`q_${options.quality}`);
  else transforms.push("q_auto");
  if (options.width) transforms.push(`w_${options.width}`);
  if (options.height) transforms.push(`h_${options.height}`);
  if (options.crop) transforms.push(`c_${options.crop}`);
  else if (options.width || options.height) transforms.push("c_limit");
  const transformString = transforms.join(",");

  // Handle full Cloudinary secure URLs
  if (/^https?:\/\//i.test(urlOrPublicId)) {
    try {
      const parsed = new URL(urlOrPublicId);
      if (parsed.hostname !== "res.cloudinary.com") return urlOrPublicId;
      const uploadMarker = "/image/upload/";
      const idx = parsed.pathname.indexOf(uploadMarker);
      if (idx === -1) return urlOrPublicId;
      const before = parsed.pathname.slice(0, idx + uploadMarker.length);
      const after = parsed.pathname.slice(idx + uploadMarker.length);
      // Avoid double-transforming if transformations are already present
      const firstSegment = after.split("/")[0] || "";
      if (firstSegment.includes("f_auto") || firstSegment.includes("q_auto")) {
        return urlOrPublicId;
      }
      parsed.pathname = `${before}${transformString}/${after}`;
      return parsed.toString();
    } catch {
      return urlOrPublicId;
    }
  }

  // Leave local relative paths untouched
  if (urlOrPublicId.startsWith("/")) return urlOrPublicId;

  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  if (!cloudName) return urlOrPublicId;

  return `https://res.cloudinary.com/${cloudName}/image/upload/${transformString}/${urlOrPublicId}`;
}

export function optimizeProductImage(
  url: string | null | undefined,
  width = 600
): string {
  if (!url) return "/product-placeholder.svg";
  return cloudinaryUrl(url, { width, quality: "auto", format: "auto", crop: "limit" });
}
