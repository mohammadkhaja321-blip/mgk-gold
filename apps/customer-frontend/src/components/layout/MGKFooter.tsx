import Link from "next/link";
import {
  Phone,
  Mail,
  MapPin,
  Heart,
  MessageCircle,
} from "lucide-react";

const FOOTER_LINKS = {
  shop: [
    { label: "All jewellery", href: "/shop" },
    { label: "Bangles", href: "/category/bangles" },
    { label: "Necklaces", href: "/category/necklaces" },
    { label: "Earrings", href: "/category/earrings" },
    { label: "Rings", href: "/category/rings" },
    { label: "Chains", href: "/category/chains" },
    { label: "Temple jewellery", href: "/category/temple-jewellery" },
  ],
  quick: [
    { label: "About Us", href: "/about" },
    { label: "Contact Us", href: "/contact" },
    { label: "Privacy Policy", href: "/privacy-policy" },
    { label: "Terms of Service", href: "/terms-of-service" },
    { label: "Data Deletion", href: "/data-deletion" },
  ],
  customer: [
    { label: "My Account", href: "/account" },
    { label: "Wishlist", href: "/wishlist" },
    { label: "Contact Us", href: "/contact" },
  ],
};

export default function MGKFooter() {
  return (
    <footer className="bg-charcoal-900 text-charcoal-300 mt-auto">
      {/* Main Footer */}
      <div className="mgk-container py-10 md:py-14">
        <div className="mgk-footer-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 md:gap-8">
          {/* Brand Column */}
          <div className="lg:col-span-1">
            <div className="mb-5">
              <span
                className="text-3xl font-bold mgk-text-gold"
                style={{ fontFamily: "var(--font-display)" }}
              >
                MGK
              </span>
              <p
                className="text-[0.65rem] tracking-[0.3em] uppercase text-charcoal-400 font-semibold -mt-0.5"
                style={{ fontFamily: "var(--font-heading)" }}
              >
                Gold Covering
              </p>
            </div>
            <p className="text-sm leading-relaxed text-charcoal-400 mb-6">
              Premium gold covering jewellery crafted with precision and love.
              Discover timeless elegance that suits every occasion and budget.
            </p>
            <div className="mgk-footer-contact">
              <a
                href="tel:8341529341"
                className="flex min-h-11 items-center gap-3 text-sm text-charcoal-200 hover:text-gold-300 transition-colors"
              >
                <Phone className="w-4 h-4 text-gold-500" />
                <span>8341529341</span>
              </a>
              <a
                href="mailto:mgkgoldcovering.help@gmail.com"
                className="flex min-h-11 items-center gap-3 text-sm text-charcoal-200 hover:text-gold-300 transition-colors"
              >
                <Mail className="w-4 h-4 text-gold-500" />
                <span>mgkgoldcovering.help@gmail.com</span>
              </a>
              <a
                href="https://wa.me/918341529341"
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center gap-3 text-sm text-charcoal-200 hover:text-gold-300 transition-colors"
              >
                <MessageCircle className="w-4 h-4 text-gold-500" />
                <span>Chat with us on WhatsApp</span>
              </a>
              <div className="flex items-start gap-3 py-2 text-sm text-charcoal-300">
                <MapPin className="w-4 h-4 text-gold-500 mt-0.5 flex-shrink-0" />
                <span>MGK Gold Covering, India</span>
              </div>
              <div className="mgk-footer-payment mt-8 border-t border-charcoal-800 pt-5">
                <p className="text-sm font-semibold text-white">Payment options</p>
                <p className="mt-1 text-sm text-charcoal-300">
                  Razorpay (UPI, cards, net banking) and Cash on Delivery
                </p>
              </div>
            </div>
          </div>

          <div className="mgk-footer-group">
            <h3>Shop</h3>
            <ul>
              {FOOTER_LINKS.shop.map((link) => (
                <li key={link.label}>
                  <Link href={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="mgk-footer-group">
            <h3>Quick Links</h3>
            <ul>
              {FOOTER_LINKS.quick.map((link) => (
                <li key={link.label}>
                  <Link href={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="mgk-footer-group">
            <h3>Customer Service</h3>
            <ul>
              {FOOTER_LINKS.customer.map((link) => (
                <li key={link.label}>
                  <Link href={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Bottom Bar */}
      <div className="border-t border-charcoal-800">
        <div className="mgk-container py-5 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-sm text-charcoal-300">
            © {new Date().getFullYear()} MGK Gold Covering. All rights reserved.
          </p>
          <p className="text-sm text-charcoal-300 flex items-center gap-1">
            Made with <Heart className="w-3 h-3 text-burgundy-500 fill-current" /> in India
          </p>
        </div>
      </div>
    </footer>
  );
}
