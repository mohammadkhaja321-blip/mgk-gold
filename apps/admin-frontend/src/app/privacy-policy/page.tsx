"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, getToken } from "@/lib/api";

type PrivacySettings = {
  brand_name: string;
  legal_business_name: string;
  website_url: string;
  registered_business_address: string;
  support_email: string;
  support_phone: string;
  privacy_contact_email: string;
  grievance_officer_name: string;
  grievance_officer_designation: string;
  grievance_contact_details: string;
  effective_date: string | null;
  last_updated: string;
  section_overrides: Record<string, string>;
  is_published: boolean;
};

type Revision = {
  id: string;
  snapshot: PrivacySettings;
  changed_by: string | null;
  created_at: string;
};

const SECTIONS = [
  ["introduction", "Introduction"],
  ["business-and-website", "Business and website identification"],
  ["information-collected", "Personal information collected"],
  ["customer-account-information", "Customer account information"],
  ["order-and-purchase-information", "Order and purchase information"],
  ["payment-information", "Payment information and processors"],
  ["shipping-and-delivery", "Shipping and delivery information"],
  ["how-information-is-used", "How information is used"],
  ["whatsapp-notifications", "WhatsApp order notifications"],
  ["customer-support", "Customer support communications"],
  ["cookies-and-tracking", "Cookies and tracking technologies"],
  ["analytics-and-advertising", "Analytics and advertising tools"],
  ["third-party-providers", "Third-party service providers"],
  ["sharing-and-disclosure", "Information sharing and disclosure"],
  ["storage-and-retention", "Data storage and retention"],
  ["security-safeguards", "Data security safeguards"],
  ["customer-rights", "Customer privacy rights"],
  ["consent-withdrawal", "Consent withdrawal"],
  ["childrens-privacy", "Children's privacy"],
  ["international-processing", "International data processing"],
  ["complaints-and-grievance", "Privacy complaints and grievance handling"],
  ["policy-changes", "Changes to this Privacy Policy"],
  ["contact-information", "Contact information"],
] as const;

const EMPTY_SETTINGS: PrivacySettings = {
  brand_name: "MGK Gold Covering",
  legal_business_name: "",
  website_url: "",
  registered_business_address: "",
  support_email: "mgkgoldcovering.help@gmail.com",
  support_phone: "8341529341",
  privacy_contact_email: "mgkgoldcovering.help@gmail.com",
  grievance_officer_name: "",
  grievance_officer_designation: "",
  grievance_contact_details: "",
  effective_date: null,
  last_updated: new Date().toISOString().slice(0, 10),
  section_overrides: {},
  is_published: true,
};

const CONFIG_FIELDS: Array<{
  key: keyof PrivacySettings;
  label: string;
  type?: "email" | "url" | "tel" | "date";
  placeholder?: string;
}> = [
  { key: "brand_name", label: "Brand name", placeholder: "MGK Gold Covering" },
  { key: "legal_business_name", label: "Legal business name", placeholder: "Confirm the registered legal entity" },
  { key: "website_url", label: "Website URL", type: "url", placeholder: "https://your-store.example" },
  { key: "registered_business_address", label: "Registered business address", placeholder: "Complete registered address" },
  { key: "support_email", label: "Customer support email", type: "email" },
  { key: "support_phone", label: "Customer support phone", type: "tel" },
  { key: "privacy_contact_email", label: "Privacy contact email", type: "email" },
  { key: "grievance_officer_name", label: "Grievance officer name", placeholder: "Confirm the appointed officer" },
  { key: "grievance_officer_designation", label: "Grievance officer designation" },
  { key: "grievance_contact_details", label: "Grievance contact details", placeholder: "Email and phone for grievances" },
  { key: "effective_date", label: "Effective date", type: "date" },
  { key: "last_updated", label: "Last updated date", type: "date" },
];

export default function PrivacyPolicyAdminPage() {
  const router = useRouter();
  const [form, setForm] = useState<PrivacySettings>(EMPTY_SETTINGS);
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const publicSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();

  async function loadData() {
    const [settings, history] = await Promise.all([
      api<PrivacySettings>("/api/privacy-policy"),
      api<{ data: Revision[] }>("/api/privacy-policy/revisions"),
    ]);
    setForm({
      ...EMPTY_SETTINGS,
      ...settings,
      effective_date: settings.effective_date || "",
      section_overrides: settings.section_overrides || {},
    });
    setRevisions(history.data || []);
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    loadData()
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load policy settings"))
      .finally(() => setLoading(false));
  }, [router]);

  function updateField(key: keyof PrivacySettings, value: string | boolean) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const saved = await api<PrivacySettings>("/api/privacy-policy", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      setForm({
        ...saved,
        effective_date: saved.effective_date || "",
        section_overrides: saved.section_overrides || {},
      });
      await loadData();
      setMessage("Privacy policy settings saved. The public page now reflects this version.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save policy settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminShell>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Privacy Policy
          </h1>
          <p className="text-sm opacity-60">
            Manage the public policy, business contacts, publication status, and saved revisions.
          </p>
        </div>
        {publicSiteUrl ? (
          <a
            className="btn btn-secondary"
            href={`${publicSiteUrl.replace(/\/+$/, "")}/privacy-policy`}
            target="_blank"
            rel="noreferrer"
          >
            Open public page
          </a>
        ) : (
          <p className="text-xs opacity-60">
            Set NEXT_PUBLIC_SITE_URL to enable a direct public-page preview link.
          </p>
        )}
      </div>

      {error && <p role="alert" className="badge badge-danger mb-4">{error}</p>}
      {message && <p role="status" className="badge badge-ok mb-4">{message}</p>}
      {loading ? (
        <p className="text-sm opacity-60">Loading policy settings…</p>
      ) : (
        <form onSubmit={onSave} className="space-y-6">
          <section className="card">
            <h2 className="mb-4 text-lg font-semibold">Business and contact details</h2>
            <p className="mb-4 text-sm opacity-65">
              Empty legal and grievance fields appear as confirmation placeholders on the public page.
              Verify these details with the business owner before publication.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              {CONFIG_FIELDS.map(({ key, label, type, placeholder }) => (
                <div key={key} className={key === "registered_business_address" || key === "grievance_contact_details" ? "md:col-span-2" : ""}>
                  <label className="text-sm font-medium" htmlFor={`policy-${key}`}>{label}</label>
                  <input
                    id={`policy-${key}`}
                    className="field mt-1"
                    type={type || "text"}
                    value={String(form[key] ?? "")}
                    placeholder={placeholder}
                    onChange={(event) => updateField(key, event.target.value)}
                    required={key === "brand_name" || key === "support_email" || key === "support_phone" || key === "privacy_contact_email" || key === "last_updated"}
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <h2 className="mb-2 text-lg font-semibold">Policy content</h2>
            <p className="mb-4 text-sm opacity-65">
              Add replacement text for any section. Leave a field blank to keep its built-in, project-specific
              wording. Text is rendered as plain text, not HTML.
            </p>
            <div className="space-y-4">
              {SECTIONS.map(([id, title], index) => (
                <div key={id}>
                  <label className="text-sm font-medium" htmlFor={`section-${id}`}>
                    {index + 1}. {title}
                  </label>
                  <textarea
                    id={`section-${id}`}
                    className="field mt-1 min-h-24"
                    maxLength={5000}
                    value={form.section_overrides[id] || ""}
                    placeholder="Optional replacement text; leave blank to use the built-in wording."
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        section_overrides: {
                          ...current.section_overrides,
                          [id]: event.target.value,
                        },
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <h2 className="mb-4 text-lg font-semibold">Publication and preview</h2>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={form.is_published}
                onChange={(event) => updateField("is_published", event.target.checked)}
              />
              <span>
                <span className="font-medium">Publish this policy</span>
                <span className="mt-1 block opacity-65">
                  When disabled, the public route displays an unpublished notice instead of the policy.
                </span>
              </span>
            </label>
            <button
              type="button"
              className="btn btn-secondary mt-4"
              onClick={() => setPreviewOpen((open) => !open)}
              aria-expanded={previewOpen}
            >
              {previewOpen ? "Hide preview" : "Preview changes"}
            </button>
            {previewOpen && (
              <div className="mt-4 rounded-xl border border-white/10 bg-black/10 p-4">
                <h3 className="text-lg font-semibold">{form.brand_name} — Privacy Policy</h3>
                <p className="mt-1 text-xs opacity-60">
                  Last updated: {form.last_updated || "Date not set"}
                  {" · "}
                  {form.is_published ? "Will be published" : "Will be unpublished"}
                </p>
                <div className="mt-4 space-y-3">
                  {SECTIONS.map(([id, title]) => (
                    <div key={id}>
                      <h4 className="font-medium">{title}</h4>
                      <p className="whitespace-pre-wrap text-sm opacity-75">
                        {form.section_overrides[id] || "Built-in project-specific wording will be shown."}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <button className="btn btn-primary mt-5" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save policy"}
            </button>
          </section>
        </form>
      )}

      <section className="card mt-6">
        <h2 className="mb-3 text-lg font-semibold">Revision history</h2>
        <p className="mb-4 text-sm opacity-65">
          The latest 30 saved versions are shown here; older revisions remain in the database.
        </p>
        {revisions.length === 0 ? (
          <p className="text-sm opacity-60">No saved revisions yet.</p>
        ) : (
          <ol className="space-y-3">
            {revisions.map((revision) => (
              <li key={revision.id} className="rounded-xl border border-white/10 p-3">
                <details>
                  <summary className="cursor-pointer text-sm">
                    {new Date(revision.created_at).toLocaleString()} —{" "}
                    {revision.snapshot.brand_name || "Privacy Policy"}
                  </summary>
                  <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs opacity-75">
                    {JSON.stringify(revision.snapshot, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>
    </AdminShell>
  );
}
