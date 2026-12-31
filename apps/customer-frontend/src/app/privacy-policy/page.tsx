import type { Metadata } from "next";
import Link from "next/link";
import { Mail, Phone, ShieldCheck } from "lucide-react";

const DEFAULT_BRAND_NAME =
  process.env.NEXT_PUBLIC_STORE_NAME?.trim() || "MGK Gold Covering";
const brandName = DEFAULT_BRAND_NAME;
const supportEmail =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || "mgkgoldcovering@gmail.com";
const supportPhone = process.env.NEXT_PUBLIC_SUPPORT_PHONE?.trim() || "8341529341";
const legalBusinessName =
  process.env.NEXT_PUBLIC_LEGAL_BUSINESS_NAME?.trim() ||
  "[Legal business name to be confirmed]";
const websiteUrl =
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || "[Website URL to be confirmed]";
const registeredAddress =
  process.env.NEXT_PUBLIC_REGISTERED_BUSINESS_ADDRESS?.trim() ||
  "[Registered business address to be confirmed]";
const privacyEmail =
  process.env.NEXT_PUBLIC_PRIVACY_CONTACT_EMAIL?.trim() || supportEmail;
const grievanceName =
  process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER_NAME?.trim() ||
  "[Grievance officer name to be confirmed]";
const grievanceDesignation =
  process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER_DESIGNATION?.trim() ||
  "[Grievance officer designation to be confirmed]";
const grievanceContact =
  process.env.NEXT_PUBLIC_GRIEVANCE_CONTACT_DETAILS?.trim() ||
  "[Grievance contact details to be confirmed]";
const effectiveDate =
  process.env.NEXT_PUBLIC_PRIVACY_POLICY_EFFECTIVE_DATE?.trim() ||
  "[Effective date to be confirmed]";
const lastUpdated =
  process.env.NEXT_PUBLIC_PRIVACY_POLICY_LAST_UPDATED?.trim() || "30 December 2026";

const sections = [
  {
    id: "introduction",
    title: "Introduction",
    paragraphs: [
      `${brandName} respects your privacy. This policy explains what personal information is handled when you browse our website, create an account, contact us, or place an order, why it is used, and how to make a privacy request.`,
      "This notice describes the website and integrations found in the project at the time it was prepared. Actual providers and settings can vary with deployment configuration. It is not legal advice and does not, by itself, make the business legally compliant.",
    ],
  },
  {
    id: "business-and-website",
    title: "Business and website identification",
    paragraphs: [
      `The website brand is ${brandName}. The legal entity and registered address have not been verified in the project and are shown as items to confirm. Please complete these details before relying on this policy as a final legal notice.`,
    ],
  },
  {
    id: "information-collected",
    title: "Personal information collected",
    paragraphs: [
      "Depending on what you do on the site, the project handles your name and mobile number; account identifiers and authentication/session tokens; saved addresses and PIN code; cart, wishlist, order, product, payment status and transaction-reference details; and messages or contact details that you choose to send through supported channels.",
      "Your account profile can also include an optional date of birth, which the project uses for birthday-reward eligibility. The checkout can request device location when you choose its location feature. If that is unavailable, an approximate IP-based location lookup may be attempted. The site also uses browser storage for login/session state and referral attribution. Server request logs and anti-abuse checks can process technical information such as IP address, request time, and browser or device headers.",
      "The login flow is phone/OTP-based. The backend may create a synthetic account email for phone-only accounts; that is not an email address supplied by the customer. Do not send payment card numbers, passwords, or OTPs to customer support.",
    ],
  },
  {
    id: "customer-account-information",
    title: "Customer account information",
    paragraphs: [
      "Accounts use a mobile number and one-time verification code. The account system stores profile information such as name, phone number, and an email field where present, along with identifiers needed to authenticate you. Authentication is provided through Supabase Auth. The website does not ask customers to create a password in its primary phone-login flow.",
    ],
  },
  {
    id: "order-and-purchase-information",
    title: "Order and purchase information",
    paragraphs: [
      "When you place an order, the system processes the selected delivery address, order number, products and quantities, prices, discounts, shipping charge, order/payment status, and related timestamps. Your order history is associated with your account so you can view and manage your orders.",
    ],
  },
  {
    id: "payment-information",
    title: "Payment information and payment processors",
    paragraphs: [
      "Online payments are integrated with Razorpay; Cash on Delivery is also supported. The application stores payment-provider identifiers, transaction references and payment status needed to reconcile an order. Payment card credentials are entered with the payment provider and are not stored in the website's application database according to the reviewed code. Please review Razorpay's own privacy terms for its processing.",
    ],
  },
  {
    id: "shipping-and-delivery",
    title: "Shipping and delivery information",
    paragraphs: [
      "A delivery address may include recipient name, phone number, address lines, city, state and PIN code. Delhivery integration code is present in the admin backend and can be enabled by deployment configuration; when used, the relevant recipient, address, parcel and order details are shared to arrange, track or support delivery. The repository does not establish that Delhivery credentials are configured in every live environment.",
    ],
  },
  {
    id: "how-information-is-used",
    title: "How personal information is used",
    paragraphs: [
      "Information is used to create and secure accounts, operate carts and wishlists, accept and fulfil orders, verify payments, arrange delivery, respond to support requests, prevent abuse, maintain service logs, and meet applicable legal or accounting obligations. Referral information may be used to attribute a partner referral and related commissions.",
      "If you choose to provide a date of birth in your account, it can be used to determine eligibility for birthday-related rewards.",
    ],
  },
  {
    id: "whatsapp-notifications",
    title: "WhatsApp order notifications",
    paragraphs: [
      "The admin backend contains WhatsApp Cloud API inbox, message and webhook functionality. Its credentials are optional and determine whether those tools can connect to Meta. The reviewed order-creation flow does not verify an automatic WhatsApp order-notification trigger. If an authorized store administrator or manager uses the WhatsApp tools, Meta may process the phone number, message content and delivery metadata they submit; only information included in a message is shared.",
      "Customers may contact the store to request that non-essential WhatsApp messages stop. Promotional messages, if introduced, must be separate from essential order or service communications and must not be a condition of purchase. The repository does not establish an active WhatsApp promotional programme.",
    ],
  },
  {
    id: "customer-support",
    title: "Customer support communications",
    paragraphs: [
      "You can contact the store using the phone number, email address, or WhatsApp link listed below. Messages you send may contain the details needed to answer your question. The website's current contact form is only a visual form and its submit handler does not transmit or store submissions; use the listed contact channels instead.",
      "For privacy requests, write to the privacy contact email and include enough information for us to identify the relevant account. We may ask for verification before disclosing or changing account information. Do not send OTPs or full payment credentials.",
    ],
  },
  {
    id: "cookies-and-tracking",
    title: "Cookies and tracking technologies",
    paragraphs: [
      "The storefront uses browser storage for authentication/session state and a referral-session identifier when a referral link is used. Supabase session handling can also use cookies. These features support sign-in, session continuity and referral attribution. No separate advertising-cookie or analytics-cookie product was found in the reviewed storefront source.",
      "You can manage browser storage and cookies in your browser settings. Blocking essential session storage or cookies may prevent account and checkout features from working correctly.",
    ],
  },
  {
    id: "analytics-and-advertising",
    title: "Analytics and advertising tools",
    paragraphs: [
      "No Google Analytics, advertising pixel, or newsletter subscription integration was found in the reviewed storefront code. Referral attribution is implemented: a referral link can create a browser-stored session identifier and send the referral code, landing page, and approximate device class (mobile or desktop) to the store API. Deployment changes may add services not reflected here.",
    ],
  },
  {
    id: "third-party-providers",
    title: "Third-party service providers",
    paragraphs: [
      "The code integrates Supabase for database and authentication; Razorpay for online payment processing; Cloudinary for product media; and configurable SMS/OTP delivery (including an SMSLocal provider in the backend). Google Maps-related location functionality is configuration-dependent. Delhivery and Meta WhatsApp Cloud API integrations are also present and depend on backend credentials and use.",
      "Address lookup can use Google Maps or OpenStreetMap Nominatim/Photon. Approximate IP geolocation can call ipwho.is, ipapi.co, or ipinfo.io. These location lookups are user-initiated in the address experience; the fallback providers receive the IP address needed for the lookup. Their own privacy terms apply.",
      "The repository's deployment documentation describes Vercel for frontends and AWS hosting options for backends. The live hosting arrangement and each provider's processing location must be confirmed from deployment settings. Providers process information only as needed for their service and under their own applicable terms.",
    ],
  },
  {
    id: "sharing-and-disclosure",
    title: "Information sharing and disclosure",
    paragraphs: [
      "Information may be shared with the providers described above to authenticate users, process payments, host or deliver the website and media, send OTPs, arrange shipping, or support communications. The business may also disclose information when required by law, to respond to valid legal process, or to protect customers, the business, and the service. Access by store personnel should be limited to business needs.",
    ],
  },
  {
    id: "storage-and-retention",
    title: "Data storage and retention",
    paragraphs: [
      "Account, address, cart, order and related records are stored in the configured Supabase project. The project does not define a complete customer-data retention schedule. Records should be retained only for as long as needed for the stated purpose and applicable legal, tax, accounting, dispute-resolution or security obligations, then securely deleted or de-identified where appropriate. The business must set and document actual retention periods with its legal and accounting advisers.",
    ],
  },
  {
    id: "security-safeguards",
    title: "Data security safeguards",
    paragraphs: [
      "The reviewed code uses authenticated account flows, server-side role checks for admin APIs, Supabase row-level security in its database design, request-security middleware, and server-side handling of payment secrets. These measures do not guarantee that every deployment is configured securely. No independent security certification or absolute security guarantee is claimed. Please report suspected account or privacy issues using the contact details below.",
    ],
  },
  {
    id: "customer-rights",
    title: "Customer privacy rights",
    paragraphs: [
      "You may contact us to request access to information associated with your account, correction of inaccurate information, deletion where it is appropriate and legally permitted, or help with a privacy concern. We may need to verify your identity and may retain information that must be kept for legal, payment, fraud-prevention or dispute reasons.",
      "As of 30 December 2026, commencement of the Digital Personal Data Protection Act, 2023 is phased. The commencement notification brought sections 1(2), 2, 18–26, 35, 38–43 and 44(1) and (3) into force on 13 November 2025; sections 6(9) and 27(1)(d) on 13 November 2026; and schedules most remaining substantive sections for 13 May 2027. The Digital Personal Data Protection Rules, 2025 brought Rules 1, 2 and 17–21 into force on 14 November 2025, Rule 4 on 14 November 2026, and schedule Rules 3, 5–16, 22 and 23 for 14 May 2027. Rights and duties under provisions not yet commenced should not be represented as already operative.",
      "The Information Technology Act, 2000 and applicable existing rules, including the SPDI Rules, 2011 where they apply, may also remain relevant during this phased commencement. The Consumer Protection (E-Commerce) Rules, 2020 may apply to the store independently. A qualified Indian privacy and consumer-law professional should confirm the provisions applicable to this business and review the policy before publication.",
    ],
  },
  {
    id: "consent-withdrawal",
    title: "Consent withdrawal",
    paragraphs: [
      "Where processing is based on consent, you can withdraw that consent by contacting us at the privacy email below. Withdrawal does not affect processing already carried out or processing that has another lawful basis. The reviewed checkout and login screens do not include an optional marketing-consent checkbox, and the project does not show a newsletter sign-up. Do not treat this policy or an order as consent to receive promotions.",
    ],
  },
  {
    id: "childrens-privacy",
    title: "Children's privacy",
    paragraphs: [
      "The project has no age-verification feature. The business should confirm its intended customer age policy and how it will handle information relating to children before publication. If you believe a child has provided personal information without appropriate authority, contact us so we can review the request.",
    ],
  },
  {
    id: "international-processing",
    title: "International data processing",
    paragraphs: [
      "Some service providers may process information in locations outside India depending on the project region, account settings and provider infrastructure. The repository does not reveal the configured data-region or actual transfer locations. The business should confirm provider locations and applicable transfer requirements with each provider and qualified counsel.",
    ],
  },
  {
    id: "complaints-and-grievance",
    title: "Privacy complaints and grievance handling",
    paragraphs: [
      "Please send a privacy complaint to the privacy contact below. For consumer grievances, the business must publish a verified grievance officer's name, designation and contact details and operate a response process consistent with applicable requirements. Those officer details are not present in the project and must be completed before publication. The Consumer Protection (E-Commerce) Rules, 2020 generally require acknowledgement within 48 hours and redressal within one month; confirm the current requirements and business-specific applicability with counsel.",
    ],
  },
  {
    id: "policy-changes",
    title: "Changes to this Privacy Policy",
    paragraphs: [
      "We may update this policy when the website, providers, data practices or applicable law changes. The date at the top shows the stated last-updated date. Material changes should be communicated through an appropriate channel, and prior versions should be retained where required.",
    ],
  },
  {
    id: "contact-information",
    title: "Contact information",
    paragraphs: [
      "Use the privacy contact email for access, correction, deletion, consent-withdrawal and privacy-complaint requests. The support channels below are the contact details currently shown by the storefront. Legal business identity, registered address and grievance officer details still require confirmation.",
    ],
  },
];

type PublicPrivacySettings = {
  brand_name?: string;
  legal_business_name?: string;
  website_url?: string;
  registered_business_address?: string;
  support_email?: string;
  support_phone?: string;
  privacy_contact_email?: string;
  grievance_officer_name?: string;
  grievance_officer_designation?: string;
  grievance_contact_details?: string;
  effective_date?: string | null;
  last_updated?: string;
  section_overrides?: Record<string, string>;
  is_published?: boolean;
};

function getCustomerApiUrl() {
  const directUrl = process.env.NEXT_PUBLIC_CUSTOMER_API_URL?.trim();
  if (directUrl) return directUrl.replace(/\/+$/, "");

  const rawUrls = process.env.NEXT_PUBLIC_APP_URLS_JSON;
  if (rawUrls) {
    try {
      const urls = JSON.parse(rawUrls) as {
        live?: { customerBackend?: unknown };
      };
      if (typeof urls.live?.customerBackend === "string") {
        return urls.live.customerBackend.replace(/\/+$/, "");
      }
    } catch (error) {
      console.error("Could not read NEXT_PUBLIC_APP_URLS_JSON for privacy settings:", error);
    }
  }

  return process.env.NODE_ENV === "production" ? "" : "http://localhost:4000";
}

function formatPolicyDate(value: string | null | undefined, fallback: string) {
  if (!value) return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function getCanonicalSiteUrl() {
  const directUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (directUrl) return directUrl;
  const rawUrls = process.env.NEXT_PUBLIC_APP_URLS_JSON;
  if (!rawUrls) return "";
  try {
    const urls = JSON.parse(rawUrls) as {
      live?: { customerFrontend?: unknown };
    };
    return typeof urls.live?.customerFrontend === "string"
      ? urls.live.customerFrontend
      : "";
  } catch (error) {
    console.error("Could not read NEXT_PUBLIC_APP_URLS_JSON for canonical URL:", error);
    return "";
  }
}

const canonicalSiteUrl = getCanonicalSiteUrl();

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "Learn how MGK Gold Covering handles account, order, payment, delivery and support information, and how to make a privacy request.",
  alternates: {
    canonical: canonicalSiteUrl
      ? new URL("/privacy-policy", canonicalSiteUrl).toString()
      : "/privacy-policy",
  },
};

function SectionText({ children }: { children: string }) {
  return <p className="mt-3 text-sm leading-7 text-charcoal-600">{children}</p>;
}

export const dynamic = "force-dynamic";

export default async function PrivacyPolicyPage() {
  const apiUrl = getCustomerApiUrl();
  let settings: PublicPrivacySettings | null = null;
  let settingsWarning = "";

  if (apiUrl) {
    try {
      const response = await fetch(`${apiUrl}/api/privacy-policy`, {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (response.status === 404) {
        settingsWarning =
          "The privacy settings endpoint was not found. Deploy or restart the customer backend to load managed settings; built-in policy wording is shown.";
      } else if (response.status === 503) {
        settingsWarning =
          "Privacy settings are not initialized. Apply the privacy policy database migration; built-in policy wording is shown.";
      } else if (!response.ok) {
        settingsWarning = `Privacy settings could not be loaded (HTTP ${response.status}). Verify the customer backend and database migration; built-in policy wording is shown.`;
      } else {
        settings = (await response.json()) as PublicPrivacySettings;
      }
    } catch {
      settingsWarning =
        "The customer API could not be reached. Built-in policy wording is shown; verify the customer API URL and availability.";
    }
  } else {
    settingsWarning =
      "The customer API URL is not configured. Built-in wording is shown; complete the deployment configuration before publishing policy changes.";
  }

  const brandName = settings?.brand_name?.trim() || DEFAULT_BRAND_NAME;
  const currentSupportEmail = settings?.support_email?.trim() || supportEmail;
  const currentSupportPhone = settings?.support_phone?.trim() || supportPhone;
  const currentPrivacyEmail =
    settings?.privacy_contact_email?.trim() || privacyEmail;
  const currentEffectiveDate = formatPolicyDate(
    settings?.effective_date,
    effectiveDate
  );
  const currentLastUpdated = formatPolicyDate(
    settings?.last_updated,
    lastUpdated
  );
  const contents = sections.map((section) => {
    const override = settings?.section_overrides?.[section.id]?.trim();
    return {
      ...section,
      paragraphs: override
        ? override
            .split(/\n\s*\n/)
            .map((paragraph) => paragraph.trim())
            .filter(Boolean)
        : section.paragraphs.map((paragraph) =>
            paragraph.replaceAll(DEFAULT_BRAND_NAME, brandName)
          ),
    };
  });

  if (settings?.is_published === false) {
    return (
      <div className="min-h-screen bg-cream-50">
        <header className="bg-charcoal-900 py-12 text-white md:py-16">
          <div className="mgk-container max-w-6xl">
            <h1
              className="text-3xl font-bold md:text-5xl"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Privacy Policy
            </h1>
          </div>
        </header>
        <main className="mgk-container max-w-3xl py-10">
          <div className="rounded-2xl border border-gold-200 bg-white p-6 shadow-card">
            <h2 className="text-xl font-bold text-charcoal-900">
              Policy temporarily unavailable
            </h2>
            <p className="mt-3 text-sm leading-7 text-charcoal-600">
              This policy has not been published. For privacy questions, contact{" "}
              <a
                className="text-burgundy-600 underline underline-offset-4"
                href={`mailto:${currentPrivacyEmail}`}
              >
                {currentPrivacyEmail}
              </a>
              .
            </p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-cream-50">
      <header className="bg-charcoal-900 py-12 text-white md:py-16">
        <div className="mgk-container max-w-6xl">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-gold-300">
            Your information, explained
          </p>
          <h1
            className="text-3xl font-bold md:text-5xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Privacy Policy
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-charcoal-300 md:text-base">
            A clear guide to the information handled when you use {brandName}.
          </p>
          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm text-charcoal-300">
            <p>
              <span className="font-semibold text-white">              Effective:</span>{" "}
              {currentEffectiveDate}
            </p>
            <p>
              <span className="font-semibold text-white">Last updated:</span>{" "}
              {currentLastUpdated}
            </p>
          </div>
        </div>
      </header>

      <main className="mgk-container max-w-6xl py-8 md:py-12">
        <div className="mb-8 flex gap-3 rounded-2xl border border-gold-200 bg-white p-4 text-sm leading-6 text-charcoal-700 shadow-card">
          <ShieldCheck
            aria-hidden="true"
            className="mt-0.5 h-5 w-5 shrink-0 text-gold-600"
          />
          <p>
            This page reflects features found in the project, not a legal
            certification. Complete the clearly marked business details and
            obtain a qualified legal review before treating it as final.
          </p>
        </div>
        {settingsWarning && (
          <p
            role="status"
            className="mb-8 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-900"
          >
            {settingsWarning}
          </p>
        )}

        <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start">
          <nav
            aria-label="Privacy policy contents"
            className="rounded-2xl border border-charcoal-100 bg-white p-5 shadow-card lg:sticky lg:top-6"
          >
            <h2
              className="mb-4 text-lg font-bold text-charcoal-900"
              style={{ fontFamily: "var(--font-heading)" }}
            >
              On this page
            </h2>
            <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-1">
              {contents.map((section, index) => (
                <li key={section.id}>
                  <a
                    className="block rounded-lg px-2 py-1.5 text-sm text-charcoal-600 underline-offset-4 hover:bg-cream-50 hover:text-burgundy-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-600"
                    href={`#${section.id}`}
                  >
                    {index + 1}. {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <article className="min-w-0 rounded-2xl border border-charcoal-100 bg-white p-5 shadow-card sm:p-8">
            {contents.map((section, index) => (
              <section
                key={section.id}
                id={section.id}
                aria-labelledby={`${section.id}-heading`}
                className="scroll-mt-8 border-b border-charcoal-100 py-6 first:pt-0 last:border-b-0 last:pb-0"
              >
                <h2
                  id={`${section.id}-heading`}
                  className="text-xl font-bold text-charcoal-900 md:text-2xl"
                  style={{ fontFamily: "var(--font-heading)" }}
                >
                  {index + 1}. {section.title}
                </h2>
                {section.paragraphs.map((paragraph) => (
                  <SectionText key={paragraph}>{paragraph}</SectionText>
                ))}

                {section.id === "business-and-website" && (
                  <dl className="mt-4 grid gap-3 rounded-xl bg-cream-50 p-4 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="font-semibold text-charcoal-800">
                        Legal business name
                      </dt>
                      <dd className="mt-1 text-charcoal-600">                      {settings?.legal_business_name?.trim() || legalBusinessName}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-charcoal-800">Brand name</dt>
                      <dd className="mt-1 text-charcoal-600">{brandName}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-charcoal-800">Website</dt>
                      <dd className="mt-1 break-words text-charcoal-600">
                        {settings?.website_url?.trim() || websiteUrl}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-charcoal-800">
                        Registered business address
                      </dt>
                      <dd className="mt-1 text-charcoal-600">
                        {settings?.registered_business_address?.trim() || registeredAddress}
                      </dd>
                    </div>
                  </dl>
                )}

                {section.id === "customer-rights" && (
                  <ul className="mt-3 list-disc space-y-1 pl-6 text-sm leading-7 text-charcoal-600">
                    <li>
                      <a
                        className="text-burgundy-600 underline underline-offset-4"
                        href="https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Digital Personal Data Protection Act commencement notification
                        (MeitY)
                      </a>
                    </li>
                    <li>
                      <a
                        className="text-burgundy-600 underline underline-offset-4"
                        href="https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Digital Personal Data Protection Rules, 2025 (MeitY)
                      </a>
                    </li>
                    <li>
                      <a
                        className="text-burgundy-600 underline underline-offset-4"
                        href="https://consumeraffairs.gov.in/public/upload/files/E%20commerce%20rules_0_1732704315.pdf"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Consumer Protection (E-Commerce) Rules, 2020
                      </a>
                    </li>
                  </ul>
                )}

                {section.id === "complaints-and-grievance" && (
                  <dl className="mt-4 grid gap-3 rounded-xl bg-cream-50 p-4 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="font-semibold text-charcoal-800">
                        Grievance officer name
                      </dt>
                      <dd className="mt-1 text-charcoal-600">
                        {settings?.grievance_officer_name?.trim() || grievanceName}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-charcoal-800">Designation</dt>
                      <dd className="mt-1 text-charcoal-600">
                        {settings?.grievance_officer_designation?.trim() ||
                          grievanceDesignation}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="font-semibold text-charcoal-800">
                        Grievance contact details
                      </dt>
                      <dd className="mt-1 text-charcoal-600">
                        {settings?.grievance_contact_details?.trim() || grievanceContact}
                      </dd>
                    </div>
                  </dl>
                )}

                {section.id === "contact-information" && (
                  <div className="mt-4 flex flex-col gap-3 rounded-xl bg-cream-50 p-4 text-sm sm:flex-row sm:flex-wrap">
                    <a
                      className="inline-flex min-h-11 items-center gap-2 text-burgundy-700 underline underline-offset-4"
                      href={`mailto:${currentPrivacyEmail}`}
                    >
                      <Mail aria-hidden="true" className="h-4 w-4" />
                      Privacy: {currentPrivacyEmail}
                    </a>
                    <a
                      className="inline-flex min-h-11 items-center gap-2 text-burgundy-700 underline underline-offset-4"
                      href={`mailto:${currentSupportEmail}`}
                    >
                      <Mail aria-hidden="true" className="h-4 w-4" />
                      Support: {currentSupportEmail}
                    </a>
                    <a
                      className="inline-flex min-h-11 items-center gap-2 text-burgundy-700 underline underline-offset-4"
                      href={`tel:${currentSupportPhone.replace(/[^\d+]/g, "")}`}
                    >
                      <Phone aria-hidden="true" className="h-4 w-4" />
                      {currentSupportPhone}
                    </a>
                  </div>
                )}
              </section>
            ))}

            <div className="mt-8 border-t border-charcoal-100 pt-5 text-sm text-charcoal-500">
              Questions about a purchase? Visit our{" "}
              <Link
                className="text-burgundy-600 underline underline-offset-4"
                href="/contact"
              >
                contact page
              </Link>
              .
            </div>
          </article>
        </div>
      </main>
      <style>{`
        @media (prefers-reduced-motion: reduce) {
          html { scroll-behavior: auto; }
        }
      `}</style>
    </div>
  );
}
