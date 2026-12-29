import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { Category } from "@/types";
import { cn } from "@/lib/utils";

interface MGKCategoryCardProps {
  category: Category;
  className?: string;
  variant?: "default" | "large";
}

export default function MGKCategoryCard({
  category,
  className,
  variant = "default",
}: MGKCategoryCardProps) {
  return (
    <Link
      href={`/category/${category.slug}`}
      className={cn(
        "group relative block overflow-hidden rounded-2xl",
        variant === "large" ? "aspect-[3/4]" : "aspect-square",
        className
      )}
    >
      {/* Background Image */}
      <div className="absolute inset-0 bg-cream-200">
        {category.image_url && (
          <Image
            src={category.image_url}
            alt={category.name}
            fill
            sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, (max-width: 1279px) 25vw, 16.67vw"
            loading="lazy"
            className="object-cover transition-transform duration-700 group-hover:scale-110"
          />
        )}
      </div>

      {/* Gradient Overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />

      {/* Gold shimmer on hover */}
      <div className="absolute inset-0 bg-gradient-to-tr from-gold-500/0 via-gold-400/0 to-gold-300/0 group-hover:from-gold-500/10 group-hover:via-gold-400/5 group-hover:to-gold-300/0 transition-all duration-500" />

      {/* Content */}
      <div className="absolute bottom-0 left-0 right-0 p-5 text-white">
        <h3
          className={cn(
            "font-bold leading-tight mb-1",
            variant === "large" ? "text-2xl" : "text-lg"
          )}
          style={{ fontFamily: "var(--font-display)" }}
        >
          {category.name}
        </h3>
        {category.product_count !== undefined && (
          <p className="text-sm text-white/70 mb-3">
            {category.product_count} Products
          </p>
        )}
        <div className="flex items-center gap-2 text-sm font-medium text-gold-300 opacity-0 group-hover:opacity-100 transform translate-y-2 group-hover:translate-y-0 transition-all duration-300">
          <span style={{ fontFamily: "var(--font-heading)" }}>Explore</span>
          <ArrowRight className="w-4 h-4" />
        </div>
      </div>
    </Link>
  );
}
