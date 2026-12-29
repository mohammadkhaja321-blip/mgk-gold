import { BannerSkeleton } from "@/components/ui/MGKSkeletons";

export default function CategoriesLoading() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading categories">
      <BannerSkeleton centered />
      <div className="mgk-container py-10">
        <div className="home-category-grid">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] rounded-xl animate-shimmer" />
          ))}
        </div>
      </div>
    </div>
  );
}
