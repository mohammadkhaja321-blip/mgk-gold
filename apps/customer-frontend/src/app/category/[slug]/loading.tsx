import { BannerSkeleton, ProductGridSkeleton } from "@/components/ui/MGKSkeletons";

export default function CategoryLoading() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading category">
      <BannerSkeleton />
      <div className="mgk-container py-10">
        <ProductGridSkeleton count={8} />
      </div>
    </div>
  );
}
