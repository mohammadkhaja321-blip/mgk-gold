import { BannerSkeleton, ProductGridSkeleton } from "@/components/ui/MGKSkeletons";

export default function Loading() {
  return (
    <div className="min-h-screen bg-background">
      <BannerSkeleton centered />
      <div className="mgk-container py-10">
        <ProductGridSkeleton count={8} />
      </div>
    </div>
  );
}
