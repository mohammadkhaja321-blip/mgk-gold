import type { Metadata } from "next";
import Link from "next/link";
import { FileText, Mail, Phone } from "lucide-react";

const brandName = process.env.NEXT_PUBLIC_STORE_NAME?.trim() || "MGK Gold Covering";
const supportEmail =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || "mgkgoldcovering.help@gmail.com";
const supportPhone = process.env.NEXT_PUBLIC_SUPPORT_PHONE?.trim() || "8341529341";
const lastUpdated = "31 December 2026";

export const metadata: Metadata = {
  title: `Terms of Service | ${brandName}`,
  description: `Terms governing browsing, ordering, payments, shipping, WhatsApp messaging, and customer accounts on ${brandName}.`,
};

const SECTIONS = [
  {
    id: "overview",
    title: "1. Overview & How Our Application Works",
    body: [
      `${brandName} is an online e-commerce storefront for gold covering jewellery. Customers can browse categories and collections, search products, save items to a wishlist, add products to a shopping cart, apply eligible coupons, and place orders for delivery across India.`,
      "By accessing or using this website, creating an account, or placing an order, you agree to these Terms of Service and our Privacy Policy.",
    ],
  },
  {
    id: "accounts",
    title: "2. Customer Accounts & Authentication",
    body: [
      "Customer accounts use mobile number and one-time verification code (OTP) authentication powered by Supabase Auth. You are responsible for maintaining access to your mobile device and keeping verification codes confidential.",
      "You may update your profile, saved addresses, and optional birthday reward date in My Account, and you may permanently delete your account at any time using the Delete account option inside My Account → Profile or by following our Data Deletion instructions.",
    ],
  },
  {
    id: "products",
    title: "3. Products, Pricing & Inventory",
    body: [
      "We strive to display accurate product descriptions, photos, pricing (in INR), and stock availability. Gold covering jewellery is fashion/imitation jewellery crafted with gold plating and is not sold as solid gold.",
      "Adding items to your cart does not permanently reserve stock. Inventory is reserved temporarily during checkout when you initiate an order. If stock becomes unavailable before payment is confirmed, the order cannot be fulfilled and any verified payment will be refunded.",
    ],
  },
  {
    id: "payments",
    title: "4. Orders, Coupons & Payments",
    body: [
      "Eligible coupons and promotional offers are validated on the server during checkout and may carry minimum order values, category restrictions, expiration dates, or usage limits.",
      "Online payments are processed through Razorpay (UPI, cards, net banking), and Cash on Delivery (COD) is available for serviceable PIN codes. We do not store card numbers, CVVs, or UPI PINs on our application servers.",
    ],
  },
  {
    id: "shipping",
    title: "5. Shipping, Delivery & Cancellations",
    body: [
      "Delivery serviceability and estimated timelines depend on your destination PIN code and logistics partner availability (including Delhivery where enabled). Tracking updates may be viewed from your order history in My Account.",
      "Orders may be cancelled from your account before dispatch, subject to shipment status. Cancelled orders release reserved inventory and, for prepaid orders, initiate refunds via the original payment method.",
    ],
  },
  {
    id: "whatsapp",
    title: "6. WhatsApp Messaging & Customer Support",
    body: [
      "We may use the WhatsApp Business Platform (Meta WhatsApp Cloud API) to respond to customer inquiries you initiate and, where enabled and permitted, to share approved order or service updates.",
      "You can request to stop receiving non-essential WhatsApp messages at any time by replying STOP or contacting our support channels listed below.",
    ],
  },
  {
    id: "partners",
    title: "7. Partner & Referral Program",
    body: [
      "Customers approved under the MGK Partner Program may share referral links to earn eligible commissions on qualifying completed orders, subject to the partner terms displayed during application and inside the Partner dashboard.",
    ],
  },
  {
    id: "conduct",
    title: "8. Acceptable Use & Intellectual Property",
    body: [
      "You agree not to misuse the platform, attempt unauthorized access, interfere with inventory/payment workflows, scrape product data abusively, or place fraudulent orders.",
      "All brand assets, product photography, text, logos, and site designs belong to their respective owners and may not be reused commercially without written permission.",
    ],
  },
  {
    id: "deletion",
    title: "9. Account Deletion & Termination",
    body: [
      "You may permanently delete your account and associated personal data anytime from My Account → Profile → Delete account. Please review our Data Deletion page for exact details on what is deleted immediately versus anonymized for statutory tax/accounting records.",
      "We may suspend or terminate accounts involved in fraud, abuse, or violations of these terms.",
    ],
  },
  {
    id: "liability",
    title: "10. Limitation of Liability & Governing Law",
    body: [
      "Our storefront is provided on an 'as is' and 'as available' basis. To the extent permitted by applicable law, our total liability arising from an order is limited to the amount paid for that specific order.",
      "These Terms of Service are governed by the laws of India. We may update these terms as features evolve; the updated date will be reflected at the top of this page.",
    ],
  },
];

export default function TermsOfServicePage() {
  return (
    <main className="min-h-screen bg-[#faf8f4] text-charcoal-900">
      <section className="bg-charcoal-900 text-white py-12 md:py-16">
        <div className="mx-auto w-full max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-gold-300 font-semibold mb-3">
            <FileText className="w-4 h-4" /> Legal & Platform Terms
          </div>
          <h1
            className="text-3xl md:text-5xl font-bold"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Terms of Service
          </h1>
          <p className="mt-3 text-charcoal-300 text-sm md:text-base max-w-2xl">
            How {brandName} operates, including ordering, payments, shipping, WhatsApp
            customer communication, and your account rights.
          </p>
          <p className="mt-4 text-xs text-charcoal-400">Last updated: {lastUpdated}</p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-4xl px-4 sm:px-6 lg:px-8 py-10 md:py-14 space-y-6">
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/privacy-policy" className="underline text-burgundy-700 font-medium">
            Privacy Policy
          </Link>
          <span className="opacity-40">·</span>
          <Link href="/data-deletion" className="underline text-burgundy-700 font-medium">
            Data Deletion Instructions
          </Link>
          <span className="opacity-40">·</span>
          <Link href="/account?tab=profile" className="underline text-burgundy-700 font-medium">
            Manage / Delete Account
          </Link>
        </div>

        <div className="space-y-5">
          {SECTIONS.map((sec) => (
            <article
              key={sec.id}
              id={sec.id}
              className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-3"
            >
              <h2
                className="text-xl font-bold text-charcoal-900"
                style={{ fontFamily: "var(--font-heading)" }}
              >
                {sec.title}
              </h2>
              {sec.body.map((p, idx) => (
                <p key={idx} className="text-sm leading-relaxed text-charcoal-700">
                  {p}
                </p>
              ))}
            </article>
          ))}
        </div>

        <div className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-2">
          <h2
            className="text-lg font-bold text-charcoal-900"
            style={{ fontFamily: "var(--font-heading)" }}
          >
            Contact Us
          </h2>
          <p className="text-sm text-charcoal-700">
            For questions about these terms or any order, reach out to our team:
          </p>
          <div className="flex flex-wrap gap-5 pt-2 text-sm">
            <a
              href={`mailto:${supportEmail}`}
              className="inline-flex items-center gap-2 font-medium text-burgundy-700 hover:underline"
            >
              <Mail className="w-4 h-4" /> {supportEmail}
            </a>
            <a
              href={`tel:${supportPhone}`}
              className="inline-flex items-center gap-2 font-medium text-burgundy-700 hover:underline"
            >
              <Phone className="w-4 h-4" /> {supportPhone}
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
