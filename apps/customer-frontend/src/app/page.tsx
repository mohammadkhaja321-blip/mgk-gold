import Link from "next/link";
import {
  ArrowRight,
  Handshake,
  ShieldCheck,
  Sparkles,
  Crown,
  Gem,
} from "lucide-react";
import MGKSectionHeading from "@/components/ui/MGKSectionHeading";
import MGKProductCard from "@/components/product/MGKProductCard";
import MGKCategoryImage from "@/components/product/MGKCategoryImage";
import HeroMedia from "@/components/home/HeroMedia";
import { fetchCategories, fetchProducts } from "@/lib/catalog";

const TRUST_BADGES = [
  { icon: Gem, title: "Premium Quality", desc: "Gold covering jewellery" },
  { icon: Handshake, title: "Trusted Craftsmanship", desc: "Thoughtful attention to detail" },
  { icon: Sparkles, title: "Elegant Designs", desc: "Temple-inspired and contemporary" },
  { icon: ShieldCheck, title: "Secure Shopping", desc: "Razorpay or cash on delivery" },
];

export default async function HomePage() {
  const [categoriesRes, featuredRes, bestsellerRes, newestRes] =
    await Promise.all([
      fetchCategories(),
      fetchProducts({ featured: true, pageSize: 8 }),
      fetchProducts({ bestseller: true, pageSize: 12 }),
      fetchProducts({ sortBy: "newest", pageSize: 12 }),
    ]);

  const { data: categories } = categoriesRes;
  const featuredProducts = featuredRes.data.slice(0, 4);
  const displayedProductIds = new Set(featuredProducts.map((product) => product.id));
  const bestsellerProducts =
    bestsellerRes.source === "api"
      ? bestsellerRes.data
          .filter((product) => !displayedProductIds.has(product.id))
          .slice(0, 4)
      : [];
  bestsellerProducts.forEach((product) => displayedProductIds.add(product.id));
  const newArrivals =
    newestRes.source === "api"
      ? newestRes.data
          .filter(
            (product) =>
              !displayedProductIds.has(product.id) &&
              Number.isFinite(Date.parse(product.created_at))
          )
          .slice(0, 4)
      : [];

  return (
    <>
      <section className="home-hero bg-[#211D1A] text-white">
        <div className="mgk-container home-hero-grid">
          <div className="home-hero-copy">
            <div
              className="home-hero-eyebrow flex items-center gap-2 animate-fade-in-up opacity-0"
              style={{ animationDelay: "0.1s" }}
            >
              <Sparkles className="w-4 h-4 text-gold-400" />
              <span
                className="text-sm font-semibold tracking-widest uppercase text-gold-300"
                style={{ fontFamily: "var(--font-heading)" }}
              >
                Premium Collection
              </span>
            </div>

            <h1
              className="home-hero-title mt-5 text-4xl md:text-5xl lg:text-6xl font-bold leading-[1.04] animate-fade-in-up opacity-0"
              style={{ fontFamily: "var(--font-display)", animationDelay: "0.2s" }}
            >
              Discover the <br className="hidden sm:block" />
              <span className="mgk-text-gold">Elegance</span> of <br className="hidden md:block" />
              Gold Covering
            </h1>

            <p
              className="home-hero-description mt-6 max-w-lg text-base leading-relaxed text-charcoal-300 md:text-lg animate-fade-in-up opacity-0"
              style={{ animationDelay: "0.3s" }}
            >
              Explore exquisite designs crafted with precision. From traditional temple jewellery to
              modern everyday pieces.
            </p>

            <div
              className="home-hero-actions mt-8 flex flex-col items-stretch gap-3 animate-fade-in-up opacity-0 sm:flex-row sm:items-center"
              style={{ animationDelay: "0.4s" }}
            >
              <Link href="/shop" className="mgk-btn mgk-btn-burgundy mgk-btn-lg w-full sm:w-auto">
                Shop Now
                <ArrowRight className="w-5 h-5" />
              </Link>
              <Link
                href="/collections"
                className="mgk-btn mgk-btn-outline-light mgk-btn-lg w-full sm:w-auto"
              >
                View Collections
              </Link>
            </div>

          </div>
          <HeroMedia
            imageSrc={featuredProducts.find((product) => product.cloudinary_image)?.cloudinary_image}
          />
        </div>
      </section>

      <section className="home-trust">
        <div className="mgk-container">
          <div className="home-trust-grid">
            {TRUST_BADGES.map((badge) => (
              <div key={badge.title} className="home-trust-item">
                <div className="home-trust-icon">
                  <badge.icon aria-hidden="true" />
                </div>
                <div>
                  <p className="home-trust-title">{badge.title}</p>
                  <p className="home-trust-description">{badge.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {categories.length > 0 && (
        <section className="home-section py-16 md:py-20">
          <div className="mgk-container">
            <MGKSectionHeading
              title="Shop by Category"
              subtitle="Find your perfect piece from our curated collections"
            />
            {categoriesRes.source === "unavailable" ? (
              <p className="py-12 text-center text-burgundy-700" role="status">
                Categories could not be loaded. Please try again later.
              </p>
            ) : categories.length === 0 ? (
              <p className="py-12 text-center text-charcoal-500">
                No categories are available right now.
              </p>
            ) : (
            <div className="home-category-grid">
              {categories.map((cat) => (
                <Link
                  key={cat.id}
                  href={`/category/${cat.slug}`}
                  className="home-category-card group"
                >
                  <div className="absolute inset-0 bg-gradient-to-br from-gold-100 to-charcoal-200" />
                  <MGKCategoryImage
                    src={cat.image_url}
                    fallbackSrc={cat.fallback_image_url}
                    alt={cat.name}
                    className="home-category-image"
                  />
                  <div className="home-category-scrim" />
                  <div className="home-category-label">
                    <h3
                      className="home-category-title"
                      style={{ fontFamily: "var(--font-display)" }}
                    >
                      {cat.name}
                    </h3>
                  </div>
                </Link>
              ))}
            </div>
            )}
          </div>
        </section>
      )}

      <section className="home-section py-16 md:py-20 bg-cream-50">
        <div className="mgk-container">
          <div className="flex items-end justify-between mb-10">
            <MGKSectionHeading
              title="Featured Collection"
              subtitle="Hand-picked pieces you'll love"
              align="left"
              showDivider={false}
              className="mb-0"
            />
            <Link
              href="/shop?featured=true"
              className="hidden md:flex items-center gap-2 text-sm font-semibold text-gold-600 hover:text-gold-700 transition-colors"
              style={{ fontFamily: "var(--font-heading)" }}
            >
              View All <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="home-product-grid grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
            {featuredProducts.map((product) => (
              <MGKProductCard key={product.id} product={product} />
            ))}
          </div>
          <div className="md:hidden mt-6 text-center">
            <Link href="/shop?featured=true" className="mgk-btn mgk-btn-secondary">
              View All Featured <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      <section className="home-section py-16 md:py-20">
        <div className="mgk-container">
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-burgundy-600 via-burgundy-500 to-burgundy-700 text-white p-10 md:p-16">
            <div className="absolute top-0 right-0 w-64 h-64 bg-gold-400/10 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2" />
            <div className="relative z-10 max-w-xl">
              <div className="flex items-center gap-2 mb-4">
                <Crown className="w-5 h-5 text-gold-300" />
                <span
                  className="text-sm font-semibold tracking-widest uppercase text-gold-300"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  Festival Collection
                </span>
              </div>
              <h2
                className="text-3xl md:text-4xl font-bold mb-4 leading-tight"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Festival Collection
              </h2>
              <p className="text-lg text-white/90 mb-6">
                Explore temple-inspired designs and statement pieces for festive occasions.
              </p>
              <Link href="/shop?festival=true" className="mgk-btn mgk-btn-primary mgk-btn-lg mgk-shimmer">
                Shop Festival Collection <ArrowRight className="w-5 h-5" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="home-section py-16 md:py-20 bg-cream-50">
        <div className="mgk-container">
          <MGKSectionHeading
            title="Bestsellers"
            subtitle="Explore pieces highlighted by our product ranking"
          />
          {bestsellerProducts.length > 0 ? (
            <div className="home-product-grid grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
              {bestsellerProducts.map((product) => (
                <MGKProductCard key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <p className="text-center text-sm text-charcoal-500">
              {bestsellerRes.source === "api" && bestsellerRes.total > 0
                ? "No additional ranked products to display here."
                : "Popularity rankings will appear here when product ranking data is available."}
            </p>
          )}
        </div>
      </section>

      <section className="home-section py-16 md:py-20">
        <div className="mgk-container">
          <div className="flex items-end justify-between mb-10">
            <MGKSectionHeading
              title="New Arrivals"
              subtitle="Recently added pieces, ordered by their product creation date"
              align="left"
              showDivider={false}
              className="mb-0"
            />
            <Link
              href="/shop?sortBy=newest"
              className="hidden md:flex items-center gap-2 text-sm font-semibold text-gold-600 hover:text-gold-700 transition-colors"
              style={{ fontFamily: "var(--font-heading)" }}
            >
              View All <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          {newArrivals.length > 0 ? (
            <div className="home-product-grid grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-6">
              {newArrivals.map((product) => (
                <MGKProductCard key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <p className="text-center text-sm text-charcoal-500">
              New arrivals will appear here when product creation dates are available.
            </p>
          )}
          {newArrivals.length > 0 && (
            <div className="md:hidden mt-6 text-center">
              <Link href="/shop?sortBy=newest" className="mgk-btn mgk-btn-secondary">
                View All New Arrivals <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}
        </div>
      </section>

      <section className="home-section mgk-benefit-section py-16 md:py-20 bg-charcoal-900 text-white">
        <div className="mgk-container">
          <MGKSectionHeading
            title="Why Choose MGK?"
            subtitle="Temple-inspired jewellery for everyday wear and special occasions"
          />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-6 mt-6">
            {[
              {
                icon: Gem,
                title: "Temple-Inspired",
                desc: "Traditional motifs and details shape the collection.",
              },
              {
                icon: Crown,
                title: "Thoughtful Details",
                desc: "A considered finish brings each design together.",
              },
              {
                icon: ShieldCheck,
                title: "Made for Occasions",
                desc: "Find pieces for celebrations and everyday styling.",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="text-center p-6 md:p-8 rounded-xl bg-charcoal-800/50 border border-charcoal-700/50 hover:border-gold-500/30 transition-colors group"
              >
                <div className="w-14 h-14 rounded-2xl bg-gold-500/10 flex items-center justify-center mx-auto mb-5 group-hover:bg-gold-500/20 transition-colors">
                  <item.icon className="w-7 h-7 text-gold-400" />
                </div>
                <h3 className="text-lg font-bold mb-3" style={{ fontFamily: "var(--font-heading)" }}>
                  {item.title}
                </h3>
                <p className="text-sm text-charcoal-300 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="home-section py-16 md:py-20">
        <div className="mgk-container">
          <div className="max-w-2xl mx-auto text-center">
            <MGKSectionHeading
              title="Stay Updated"
              subtitle="Get updates about new arrivals and collections."
            />
            <p className="mx-auto max-w-md rounded-lg border border-charcoal-200 bg-white/70 px-4 py-3 text-sm text-charcoal-600" role="status">
              Newsletter signup is not available yet. Please check back soon.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
