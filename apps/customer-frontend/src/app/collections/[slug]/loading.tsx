import { BannerSkeleton, ProductGridSkeleton } from "@/components/ui/MGKSkeletons";

export default function CollectionDetailLoading() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading collection">
      <BannerSkeleton />
      <div className="mgk-container py-10">
        <ProductGridSkeleton count={8} />
      </div>
    </div>
  );
}
