import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Mail, Phone, Trash2 } from "lucide-react";

const brandName = process.env.NEXT_PUBLIC_STORE_NAME?.trim() || "MGK Gold Covering";
const supportEmail =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || "mgkgoldcovering.help@gmail.com";
const supportPhone = process.env.NEXT_PUBLIC_SUPPORT_PHONE?.trim() || "8341529341";
const lastUpdated = "31 December 2026";

export const metadata: Metadata = {
  title: `User Data Deletion | ${brandName}`,
  description: `How to permanently delete your ${brandName} account and personal data (Meta / WhatsApp & website compliance).`,
};

export default function DataDeletionPage() {
  return (
    <main className="min-h-screen bg-[#faf8f4] text-charcoal-900">
      <section className="bg-charcoal-900 text-white py-12 md:py-16">
        <div className="mx-auto w-full max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-gold-300 font-semibold mb-3">
            <Trash2 className="w-4 h-4" /> Privacy & Meta Compliance
          </div>
          <h1
            className="text-3xl md:text-5xl font-bold"
            style={{ fontFamily: "var(--font-display)" }}
          >
            User Data Deletion Instructions
          </h1>
          <p className="mt-3 text-charcoal-300 text-sm md:text-base max-w-2xl">
            How {brandName} collects your data, how the application works, and how you can
            permanently delete your account and personal information at any time.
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
          <Link href="/terms-of-service" className="underline text-burgundy-700 font-medium">
            Terms of Service
          </Link>
        </div>

        {/* Option 1: Instant self-service deletion */}
        <article className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-4">
          <h2
            className="text-xl font-bold text-charcoal-900"
            style={{ fontFamily: "var(--font-heading)" }}
          >
            Option 1: Delete Your Account Instantly (Self-Service)
          </h2>
          <p className="text-sm text-charcoal-700">
            Every registered customer can permanently delete their account directly inside the
            website — no waiting required:
          </p>
          <ol className="list-decimal list-inside space-y-2 text-sm text-charcoal-800">
            <li>
              Sign in to your {brandName} account using your mobile number and OTP.
            </li>
            <li>
              Open{" "}
              <Link href="/account?tab=profile" className="underline font-semibold text-burgundy-700">
                My Account → Profile
              </Link>
              .
            </li>
            <li>
              Scroll to the <strong>Delete Account</strong> section and click{" "}
              <strong>Delete account</strong>.
            </li>
            <li>
              Type <code>DELETE</code> in the confirmation dialog and click{" "}
              <strong>Permanently Delete Account</strong>.
            </li>
          </ol>
          <div className="pt-1">
            <Link
              href="/account?tab=profile"
              className="mgk-btn mgk-btn-primary inline-flex items-center gap-2 text-sm"
            >
              <Trash2 className="w-4 h-4" /> Go to My Account to Delete Account
            </Link>
          </div>
        </article>

        {/* Option 2: Manual request */}
        <article className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-3">
          <h2
            className="text-xl font-bold text-charcoal-900"
            style={{ fontFamily: "var(--font-heading)" }}
          >
            Option 2: Request Deletion by Email or Phone
          </h2>
          <p className="text-sm text-charcoal-700">
            If you no longer have access to your registered mobile number, or if you only
            interacted with us via WhatsApp, send a deletion request using one of the channels
            below with the subject <strong>&ldquo;Data Deletion Request&rdquo;</strong> and your
            registered mobile number:
          </p>
          <div className="flex flex-wrap gap-5 pt-1 text-sm">
            <a
              href={`mailto:${supportEmail}?subject=Data%20Deletion%20Request`}
              className="inline-flex items-center gap-2 font-semibold text-burgundy-700 hover:underline"
            >
              <Mail className="w-4 h-4" /> {supportEmail}
            </a>
            <a
              href={`tel:${supportPhone}`}
              className="inline-flex items-center gap-2 font-semibold text-burgundy-700 hover:underline"
            >
              <Phone className="w-4 h-4" /> {supportPhone}
            </a>
          </div>
          <p className="text-xs text-charcoal-500">
            Verified manual deletion requests are processed within <strong>7 business days</strong>.
            Never send OTPs, passwords, or payment card details.
          </p>
        </article>

        {/* What gets deleted vs retained */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <article className="bg-white rounded-2xl border border-emerald-200 p-6 space-y-3">
            <h3 className="font-bold text-emerald-900 flex items-center gap-2 text-base">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" /> Permanently Deleted
            </h3>
            <ul className="space-y-1.5 text-sm text-charcoal-700 list-disc list-inside">
              <li>Authentication account (Supabase Auth login)</li>
              <li>Customer profile (name, phone number, email, date of birth)</li>
              <li>Saved delivery addresses &amp; PIN codes</li>
              <li>Shopping cart &amp; wishlist items</li>
              <li>Product reviews &amp; OTP verification records</li>
              <li>Coupon assignments &amp; promotional notifications</li>
              <li>WhatsApp chat conversations &amp; message history linked to your account</li>
              <li>Personal identifiers linked to past orders</li>
            </ul>
          </article>

          <article className="bg-white rounded-2xl border border-amber-200 p-6 space-y-3">
            <h3 className="font-bold text-amber-900 flex items-center gap-2 text-base">
              <AlertTriangle className="w-5 h-5 text-amber-600" /> Anonymized / Legal Retention
            </h3>
            <p className="text-sm text-charcoal-700 leading-relaxed">
              For statutory accounting, GST/tax compliance, and fraud prevention under Indian
              law, completed transaction totals (order ID, line-item amounts, and payment status)
              may be retained in <strong>anonymized form</strong> with your account link, name,
              phone number, and delivery address removed.
            </p>
            <p className="text-xs text-charcoal-500">
              Account deletion is permanent and cannot be undone. Creating a new account later
              will not restore deleted history or rewards.
            </p>
          </article>
        </div>

        {/* How the app uses data summary */}
        <article className="bg-white rounded-2xl border border-charcoal-100 p-6 space-y-2.5">
          <h2
            className="text-lg font-bold text-charcoal-900"
            style={{ fontFamily: "var(--font-heading)" }}
          >
            How {brandName} Processes Your Data
          </h2>
          <p className="text-sm text-charcoal-700 leading-relaxed">
            Our application uses your phone number for OTP login, your address to calculate
            serviceability and deliver orders, Razorpay for online payments (or Cash on
            Delivery), and optionally the Meta WhatsApp Cloud API to support customer
            conversations you initiate or approve. We never sell personal data to third parties.
          </p>
        </article>
      </section>
    </main>
  );
}
