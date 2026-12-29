export function ProductCardSkeleton() {
  return (
    <div className="mgk-product-card mgk-skeleton-card" aria-hidden="true">
      <div className="mgk-product-image-wrap animate-shimmer" />
      <div className="mgk-product-card-content gap-2">
        <div className="mgk-skeleton-line h-2.5 w-16 rounded-full animate-shimmer" />
        <div className="mgk-skeleton-line h-4 w-4/5 rounded-md animate-shimmer" />
        <div className="mgk-skeleton-line h-4 w-3/5 rounded-md animate-shimmer" />
        <div className="flex items-center gap-2 mt-1">
          <div className="mgk-skeleton-line h-5 w-20 rounded-md animate-shimmer" />
          <div className="mgk-skeleton-line h-3.5 w-12 rounded-md animate-shimmer" />
        </div>
        <div className="mgk-skeleton-line h-3 w-16 rounded-md animate-shimmer mt-1" />
        <div className="flex items-center gap-2 mt-2">
          <div className="h-[44px] w-[44px] flex-shrink-0 rounded-lg animate-shimmer" />
          <div className="h-[44px] flex-1 rounded-lg animate-shimmer" />
        </div>
      </div>
    </div>
  );
}

export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6">
      {Array.from({ length: count }).map((_, i) => (
        <ProductCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function BannerSkeleton({ centered = false }: { centered?: boolean }) {
  return (
    <div className="bg-charcoal-900 py-12" aria-hidden="true">
      <div className={`mgk-container ${centered ? "flex flex-col items-center text-center" : ""}`}>
        <div className="h-9 w-56 max-w-full rounded-lg bg-white/10 mb-3 animate-pulse" />
        <div className="h-4 w-80 max-w-full rounded-md bg-white/10 animate-pulse" />
      </div>
    </div>
  );
}

export function ProductDetailSkeleton() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading product">
      <div className="bg-charcoal-50 border-b border-charcoal-100">
        <div className="mgk-container py-3">
          <div className="h-4 w-64 max-w-full rounded-md animate-shimmer" />
        </div>
      </div>
      <div className="mgk-container py-8 md:py-12">
        <div className="grid lg:grid-cols-2 gap-10">
          <div>
            <div className="aspect-square rounded-2xl animate-shimmer mb-4" />
            <div className="flex gap-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="w-20 h-20 rounded-xl animate-shimmer flex-shrink-0" />
              ))}
            </div>
          </div>
          <div className="space-y-4">
            <div className="h-3.5 w-24 rounded-full animate-shimmer" />
            <div className="h-10 w-4/5 rounded-lg animate-shimmer" />
            <div className="h-4 w-32 rounded-md animate-shimmer" />
            <div className="flex items-center gap-3 pt-1">
              <div className="h-9 w-32 rounded-lg animate-shimmer" />
              <div className="h-6 w-20 rounded-md animate-shimmer" />
            </div>
            <div className="space-y-2 pt-2">
              <div className="h-4 w-full rounded-md animate-shimmer" />
              <div className="h-4 w-11/12 rounded-md animate-shimmer" />
              <div className="h-4 w-3/4 rounded-md animate-shimmer" />
            </div>
            <div className="flex items-center gap-4 pt-4">
              <div className="h-12 w-32 rounded-xl animate-shimmer" />
              <div className="h-12 flex-1 rounded-xl animate-shimmer" />
              <div className="h-12 w-12 rounded-full animate-shimmer" />
            </div>
            <div className="grid grid-cols-3 gap-3 pt-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-16 rounded-xl animate-shimmer" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
