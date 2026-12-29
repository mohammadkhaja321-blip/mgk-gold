import type { Metadata, Viewport } from "next";
import { Playfair_Display, Inter } from "next/font/google";
import MGKHeader from "@/components/layout/MGKHeader";
import MGKFooter from "@/components/layout/MGKFooter";
import HomeIntro from "@/components/home/HomeIntro";
import PartnerTracker from "@/components/PartnerTracker";
import "./globals.css";

const playfair = Playfair_Display({
  variable: "--font-display",
  subsets: ["latin"],
  display: "swap",
});

const inter = Inter({
  variable: "--font-body",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "MGK Gold Covering | Premium Gold Covering jewellery",
    template: "%s | MGK Gold Covering",
  },
  description:
    "Discover premium gold covering jewellery at MGK Gold Covering. Shop 1000+ exquisite designs in bangles, necklaces, earrings, rings & temple jewellery. Free shipping on orders above ₹999.",
  keywords: [
    "gold covering jewellery",
    "imitation jewellery",
    "bangles",
    "necklaces",
    "earrings",
    "temple jewellery",
    "gold plated jewellery",
    "MGK Gold Covering",
  ],
  authors: [{ name: "MGK Gold Covering" }],
  openGraph: {
    title: "MGK Gold Covering | Premium Gold Covering jewellery",
    description:
      "Shop 1000+ exquisite gold covering jewellery designs. Bangles, necklaces, earrings, rings & more.",
    siteName: "MGK Gold Covering",
    locale: "en_IN",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${playfair.variable} ${inter.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <PartnerTracker />
        <MGKHeader />
        <main className="flex-1">{children}</main>
        <MGKFooter />
        <HomeIntro />
      </body>
    </html>
  );
}
