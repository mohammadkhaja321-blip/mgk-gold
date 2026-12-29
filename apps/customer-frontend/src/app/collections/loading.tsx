import { BannerSkeleton } from "@/components/ui/MGKSkeletons";

export default function CollectionsLoading() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading collections">
      <BannerSkeleton centered />
      <div className="mgk-container py-10">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-[4/3] rounded-2xl animate-shimmer" />
          ))}
        </div>
      </div>
    </div>
  );
}
