import type { Metadata } from "next";
import { Crown, Gem, ShieldCheck, Users, Heart, Star } from "lucide-react";
import MGKSectionHeading from "@/components/ui/MGKSectionHeading";

export const metadata: Metadata = {
  title: "About Us",
  description:
    "Learn about MGK Gold Covering — our story, values, and commitment to premium gold covering jewellery. Serving 10,000+ happy customers across India.",
};

export default function AboutPage() {
  return (
    <div className="min-h-screen">
      {/* Hero */}
      <section className="relative bg-gradient-to-br from-charcoal-900 via-charcoal-800 to-charcoal-900 text-white py-20 md:py-28 overflow-hidden">
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: `radial-gradient(circle at 1px 1px, rgba(212,160,23,0.5) 1px, transparent 0)`,
            backgroundSize: "40px 40px",
          }}
        />
        <div className="mgk-container relative z-10 text-center max-w-3xl mx-auto">
          <div className="flex items-center justify-center gap-2 mb-4">
            <Crown className="w-5 h-5 text-gold-400" />
            <span
              className="text-sm tracking-widest uppercase text-gold-300 font-semibold"
              style={{ fontFamily: "var(--font-heading)" }}
            >
              Our Story
            </span>
          </div>
          <h1
            className="text-4xl md:text-5xl font-bold mb-6"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Crafting <span className="mgk-text-gold">Elegance</span>, <br />
            One Piece at a Time
          </h1>
          <p className="text-lg text-charcoal-300 leading-relaxed">
            MGK Gold Covering is more than a jewellery store — it&apos;s a passion for bringing
            the beauty of gold to everyone, with premium quality craftsmanship at accessible prices.
          </p>
        </div>
      </section>

      {/* Values */}
      <section className="py-16 md:py-20">
        <div className="mgk-container">
          <MGKSectionHeading
            title="What We Stand For"
            subtitle="Our values define every piece we create"
          />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {[
              {
                icon: Gem,
                title: "Premium Quality",
                desc: "We use only the finest materials and techniques. Every piece of jewellery undergoes rigorous quality checks to ensure it meets our high standards.",
              },
              {
                icon: Heart,
                title: "Customer First",
                desc: "Your satisfaction is our priority. From easy returns to responsive support, we're dedicated to making your shopping experience delightful.",
              },
              {
                icon: ShieldCheck,
                title: "Trust & Transparency",
                desc: "What you see is what you get. We're transparent about our materials, pricing, and policies. No hidden costs, no surprises.",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="mgk-card p-8 text-center hover:border-gold-200"
              >
                <div className="w-14 h-14 rounded-2xl bg-gold-50 flex items-center justify-center mx-auto mb-5">
                  <item.icon className="w-7 h-7 text-gold-600" />
                </div>
                <h3
                  className="text-lg font-bold text-charcoal-900 mb-3"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  {item.title}
                </h3>
                <p className="text-sm text-charcoal-500 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="py-16 bg-cream-50">
        <div className="mgk-container">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8 text-center">
            {[
              { value: "1000+", label: "Products" },
              { value: "10K+", label: "Happy Customers" },
              { value: "4.8", label: "Average Rating", icon: Star },
              { value: "5+", label: "Years of Trust" },
            ].map((stat) => (
              <div key={stat.label}>
                <div
                  className="text-3xl md:text-4xl font-bold text-gold-600 flex items-center justify-center gap-1"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  {stat.value}
                  {stat.icon && <stat.icon className="w-6 h-6 fill-current" />}
                </div>
                <p className="text-sm text-charcoal-500 mt-1">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-16 md:py-20">
        <div className="mgk-container text-center max-w-2xl mx-auto">
          <MGKSectionHeading
            title="Ready to Explore?"
            subtitle="Discover our complete collection of premium gold covering jewellery"
          />
          <a href="/shop" className="mgk-btn mgk-btn-primary mgk-btn-lg mgk-shimmer">
            Shop Now
          </a>
        </div>
      </section>
    </div>
  );
}
