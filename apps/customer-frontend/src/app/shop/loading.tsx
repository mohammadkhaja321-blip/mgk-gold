import { BannerSkeleton, ProductCardSkeleton } from "@/components/ui/MGKSkeletons";

export default function ShopLoading() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading shop">
      <BannerSkeleton centered />
      <div className="mgk-container py-8">
        <div className="flex flex-col lg:flex-row gap-8">
          <div className="h-12 rounded-xl animate-shimmer lg:hidden" />
          <aside className="hidden lg:block w-64 flex-shrink-0 space-y-6">
            <div className="h-11 rounded-lg animate-shimmer" />
            <div className="space-y-2.5">
              <div className="h-4 w-24 rounded-md animate-shimmer" />
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="h-9 rounded-lg animate-shimmer" />
              ))}
            </div>
          </aside>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-4 mb-6">
              <div className="h-5 w-36 rounded-md animate-shimmer" />
              <div className="h-10 w-40 rounded-lg animate-shimmer" />
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 md:gap-6">
              {Array.from({ length: 9 }).map((_, i) => (
                <ProductCardSkeleton key={i} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
