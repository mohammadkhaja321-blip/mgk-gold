"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import MediaGalleryInput, { type MediaItem } from "@/components/MediaGalleryInput";
import { api, formatINR, getToken } from "@/lib/api";

type Category = { id: string; name: string };

type Product = {
  id: string;
  name: string;
  sku: string;
  price: number;
  original_price: number | null;
  short_description: string | null;
  description: string | null;
  stock_quantity: number;
  low_stock_threshold: number;
  amazon_url: string | null;
  flipkart_url: string | null;
  category_id: string | null;
  cloudinary_image: string | null;
  cloudinary_public_id?: string | null;
  is_featured: boolean;
  is_bestseller: boolean;
  is_new_arrival: boolean;
  is_festival_special: boolean;
  is_active: boolean;
  material: string | null;
  finish: string | null;
  net_quantity?: number | null;
  net_quantity_unit?: "g" | "kg" | "pcs" | "pair" | "set" | "ml" | "L" | "other" | null;
  net_quantity_unit_custom?: string | null;
  partner_commission_type?: "default" | "custom";
  partner_commission_percentage?: number | null;
  global_default_commission_rate?: number;
  images?: Array<{
    id: string;
    image_url: string;
    public_id?: string | null;
    media_type?: string;
    sort_order: number;
    is_primary?: boolean;
  }>;
};

export default function EditProductPage() {
  const params = useParams();
  const id = String(params.id || "");
  const router = useRouter();
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Product | null>(null);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [quickCatOpen, setQuickCatOpen] = useState(false);
  const [quickCatName, setQuickCatName] = useState("");
  const [aliases, setAliases] = useState<Array<{ id: string; alias: string; language: string; alias_type: string }>>([]);
  const [newAlias, setNewAlias] = useState("");
  const [newAliasLang, setNewAliasLang] = useState<"en" | "te" | "hi" | "hinglish" | "tinglish" | "other">("en");
  const [aliasBusy, setAliasBusy] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    Promise.all([
      api<Product>(`/api/products/${id}`),
      api<{ data: Category[] }>("/api/categories"),
      api<{ data: Array<{ id: string; alias: string; language: string; alias_type: string }> }>(
        `/api/search/products/${id}/aliases`
      ).catch(() => ({ data: [] })),
    ])
      .then(([product, cats, aliasRes]) => {
        setForm(product);
        setCategories(cats.data);
        setAliases(aliasRes.data || []);

        // Build media items from existing product data
        const items: MediaItem[] = [];
        if (product.images && product.images.length > 0) {
          // Use product_images table data
          product.images
            .sort((a, b) => a.sort_order - b.sort_order)
            .forEach((img, i) => {
              items.push({
                id: img.id,
                url: img.image_url,
                public_id: img.public_id || null,
                media_type: (img.media_type as "image" | "video") || "image",
                sort_order: i,
                is_primary: Boolean(img.is_primary),
              });
            });
        } else if (product.cloudinary_image) {
          // Fall back to cloudinary_image field
          items.push({
            url: product.cloudinary_image,
            public_id: product.cloudinary_public_id || null,
            media_type: "image",
            sort_order: 0,
            is_primary: true,
          });
        }
        setMediaItems(items);
      })
      .catch((err) => setError(err.message));
  }, [id, router]);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!form || mediaUploading || saving) return;
    setSaving(true);
    setError("");
    try {
      const primaryImage =
        mediaItems.find((i) => i.is_primary && i.media_type === "image") ||
        mediaItems.find((i) => i.media_type === "image");

      if (form.partner_commission_type === "custom") {
        const pct = Number(form.partner_commission_percentage);
        if (
          form.partner_commission_percentage === null ||
          form.partner_commission_percentage === undefined ||
          !Number.isFinite(pct) ||
          pct < 0 ||
          pct > 100
        ) {
          setError("Enter a valid custom commission percentage between 0 and 100.");
          setSaving(false);
          return;
        }
      }

      // Save product fields
      await api(`/api/products/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: form.name,
          sku: form.sku,
          price: Number(form.price),
          original_price: form.original_price ? Number(form.original_price) : null,
          short_description: form.short_description,
          description: form.description,
          category_id: form.category_id || null,
          cloudinary_image: primaryImage?.url || null,
          cloudinary_public_id: primaryImage?.public_id || null,
          is_featured: form.is_featured,
          is_bestseller: form.is_bestseller,
          is_new_arrival: form.is_new_arrival,
          is_festival_special: form.is_festival_special,
          is_active: form.is_active,
          material: form.material,
          finish: form.finish,
          net_quantity:
            form.net_quantity === null || form.net_quantity === undefined
              ? null
              : Number(form.net_quantity),
          net_quantity_unit: form.net_quantity_unit || null,
          net_quantity_unit_custom:
            form.net_quantity_unit === "other"
              ? form.net_quantity_unit_custom?.trim() || null
              : null,
          stock_quantity: Number(form.stock_quantity),
          low_stock_threshold: Number(form.low_stock_threshold),
          amazon_url: form.amazon_url || null,
          flipkart_url: form.flipkart_url || null,
          partner_commission_type: form.partner_commission_type || "default",
          partner_commission_percentage:
            form.partner_commission_type === "custom"
              ? Number(form.partner_commission_percentage)
              : null,
        }),
      });

      // Save media gallery (backend deletes replaced/removed unreferenced Cloudinary assets only AFTER DB succeeds)
      const mediaResult = await api<{
        cleanup?: { failed?: Array<{ public_id: string; error: string }> };
      }>(`/api/products/${id}/media`, {
        method: "PUT",
        body: JSON.stringify({
          items: mediaItems.map((item, index) => ({
            url: item.url,
            public_id: item.public_id || null,
            media_type: item.media_type,
            sort_order: index,
            is_primary: Boolean(item.is_primary),
          })),
        }),
      });

      if (mediaResult?.cleanup?.failed && mediaResult.cleanup.failed.length > 0) {
        setError(
          `Product saved, but ${mediaResult.cleanup.failed.length} removed Cloudinary image(s) could not be deleted automatically.`
        );
        return;
      }

      router.push("/products");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (!form) {
    return (
      <AdminShell>
        <p className="opacity-60">{error || "Loading product…"}</p>
      </AdminShell>
    );
  }

  return (
    <AdminShell>
      <div className="flex items-center justify-between mb-6 gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Edit product
          </h1>
          <p className="text-sm opacity-60">{form.sku}</p>
        </div>
        <Link href="/products" className="btn btn-ghost">
          Back
        </Link>
      </div>

      {error && <p className="badge badge-danger mb-4">{error}</p>}

      <form onSubmit={onSave} className="card grid gap-3 md:grid-cols-2">
        <div>
          <label className="text-sm font-medium">Name</label>
          <input
            className="field mt-1"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">SKU</label>
          <input
            className="field mt-1"
            required
            value={form.sku}
            onChange={(e) => setForm({ ...form, sku: e.target.value })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Price</label>
          <input
            className="field mt-1"
            type="number"
            min="0"
            required
            value={form.price}
            onChange={(e) => setForm({ ...form, price: Number(e.target.value) })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Original price</label>
          <input
            className="field mt-1"
            type="number"
            min="0"
            value={form.original_price ?? ""}
            onChange={(e) =>
              setForm({
                ...form,
                original_price: e.target.value ? Number(e.target.value) : null,
              })
            }
          />
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="text-sm font-medium">Category</label>
            <div className="flex items-center gap-3">
              {form.category_id && (
                <>
                  <button
                    type="button"
                    className="text-xs font-semibold underline opacity-80 hover:opacity-100"
                    onClick={() => setForm({ ...form, category_id: null })}
                  >
                    Clear from product
                  </button>
                  <button
                    type="button"
                    className="text-xs font-semibold underline text-[#b42318] opacity-85 hover:opacity-100"
                    onClick={async () => {
                      const cat = categories.find((c) => c.id === form.category_id);
                      if (!cat) return;
                      if (
                        !confirm(
                          `Permanently remove category "${cat.name}"? Products using it will become Uncategorized.`
                        )
                      ) {
                        return;
                      }
                      setError("");
                      try {
                        await api(`/api/categories/${cat.id}?mode=delete&reassignTo=none`, {
                          method: "DELETE",
                        });
                        setCategories((prev) => prev.filter((c) => c.id !== cat.id));
                        setForm((prev) => (prev ? { ...prev, category_id: null } : prev));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not remove category");
                      }
                    }}
                  >
                    Delete category
                  </button>
                </>
              )}
              <button
                type="button"
                className="text-xs font-semibold underline opacity-80"
                onClick={() => setQuickCatOpen((v) => !v)}
              >
                {quickCatOpen ? "Cancel" : "+ New category"}
              </button>
            </div>
          </div>
          <select
            className="field mt-1"
            value={form.category_id || ""}
            onChange={(e) => setForm({ ...form, category_id: e.target.value || null })}
          >
            <option value="">Uncategorized</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {quickCatOpen && (
            <div className="flex gap-2 mt-2">
              <input
                className="field text-xs py-1.5"
                placeholder="New category name…"
                value={quickCatName}
                onChange={(e) => setQuickCatName(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary text-xs py-1.5 px-3"
                onClick={async () => {
                  const clean = quickCatName.trim();
                  if (!clean) return;
                  try {
                    const c = await api<Category>("/api/categories", {
                      method: "POST",
                      body: JSON.stringify({ name: clean, is_active: true, is_visible: true }),
                    });
                    setCategories((prev) => [...prev, c]);
                    setForm((prev) => (prev ? { ...prev, category_id: c.id } : prev));
                    setQuickCatName("");
                    setQuickCatOpen(false);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Could not create category");
                  }
                }}
              >
                Add
              </button>
            </div>
          )}
        </div>
        <div>
          <label className="text-sm font-medium">Stock quantity</label>
          <input
            className="field mt-1"
            type="number"
            min="0"
            value={form.stock_quantity}
            onChange={(e) => setForm({ ...form, stock_quantity: Number(e.target.value) })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Low stock threshold</label>
          <input
            className="field mt-1"
            type="number"
            min="0"
            value={form.low_stock_threshold}
            onChange={(e) =>
              setForm({ ...form, low_stock_threshold: Number(e.target.value) })
            }
          />
        </div>
        <div>
          <label className="text-sm font-medium">Amazon link</label>
          <input
            className="field mt-1"
            type="url"
            value={form.amazon_url || ""}
            onChange={(e) => setForm({ ...form, amazon_url: e.target.value || null })}
            placeholder="https://www.amazon.in/..."
          />
        </div>
        <div>
          <label className="text-sm font-medium">Flipkart link</label>
          <input
            className="field mt-1"
            type="url"
            value={form.flipkart_url || ""}
            onChange={(e) => setForm({ ...form, flipkart_url: e.target.value || null })}
            placeholder="https://www.flipkart.com/..."
          />
        </div>
        <div className="md:col-span-2">
          <MediaGalleryInput
            items={mediaItems}
            onChange={setMediaItems}
            onUploadingChange={setMediaUploading}
            max={10}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Material</label>
          <input
            className="field mt-1"
            value={form.material || ""}
            onChange={(e) => setForm({ ...form, material: e.target.value || null })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Finish</label>
          <input
            className="field mt-1"
            value={form.finish || ""}
            onChange={(e) => setForm({ ...form, finish: e.target.value || null })}
          />
        </div>
        <div className="md:col-span-2">
          <label className="text-sm font-medium">Short description</label>
          <input
            className="field mt-1"
            value={form.short_description || ""}
            onChange={(e) => setForm({ ...form, short_description: e.target.value || null })}
          />
        </div>
        <div className="md:col-span-2">
          <label className="text-sm font-medium">Description</label>
          <textarea
            className="field mt-1 min-h-[120px]"
            value={form.description || ""}
            onChange={(e) => setForm({ ...form, description: e.target.value || null })}
          />
        </div>

        <div className="md:col-span-2 rounded-xl border p-4 space-y-3" style={{ borderColor: "#d5dae2", background: "#f6f7f8" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider">Internal Product Information (Admin-Only)</span>
            <span className="badge badge-muted">Hidden from customers</span>
          </div>
          <p className="text-xs opacity-70">
            Strictly internal. Separate from inventory stock and packed courier parcel weight. Never returned on customer APIs or storefront pages.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs font-medium block mb-1">Net Quantity</label>
              <input
                className="field"
                type="number"
                min="0"
                step="0.001"
                placeholder="e.g. 45.5 or 1"
                value={form.net_quantity ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    net_quantity: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </div>
            <div>
              <label className="text-xs font-medium block mb-1">Net Quantity Unit</label>
              <select
                className="field"
                value={form.net_quantity_unit || ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    net_quantity_unit: (e.target.value || null) as Product["net_quantity_unit"],
                    net_quantity_unit_custom:
                      e.target.value === "other" ? form.net_quantity_unit_custom || "" : null,
                  })
                }
              >
                <option value="">Not specified</option>
                <option value="g">Gram (g)</option>
                <option value="kg">Kilogram (kg)</option>
                <option value="pcs">Piece (pcs)</option>
                <option value="pair">Pair</option>
                <option value="set">Set</option>
                <option value="ml">Millilitre (ml)</option>
                <option value="L">Litre (L)</option>
                <option value="other">Other (custom)</option>
              </select>
            </div>
            {form.net_quantity_unit === "other" && (
              <div>
                <label className="text-xs font-medium block mb-1">Custom Unit</label>
                <input
                  className="field"
                  maxLength={40}
                  required
                  placeholder="e.g. strand, box"
                  value={form.net_quantity_unit_custom || ""}
                  onChange={(e) =>
                    setForm({ ...form, net_quantity_unit_custom: e.target.value })
                  }
                />
              </div>
            )}
          </div>
        </div>

        <div className="md:col-span-2 rounded-xl border p-4 space-y-3" style={{ borderColor: "#e4e0d6", background: "#faf8f3" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider">Partner Commission Configuration</span>
            <span className="text-xs opacity-70">
              Global default: {form.global_default_commission_rate ?? 10}%
            </span>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="edit-comm-mode"
                checked={(form.partner_commission_type || "default") === "default"}
                onChange={() =>
                  setForm({ ...form, partner_commission_type: "default", partner_commission_percentage: null })
                }
              />
              Use Default Partner Commission ({form.global_default_commission_rate ?? 10}%)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="edit-comm-mode"
                checked={form.partner_commission_type === "custom"}
                onChange={() =>
                  setForm({
                    ...form,
                    partner_commission_type: "custom",
                    partner_commission_percentage:
                      form.partner_commission_percentage ?? form.global_default_commission_rate ?? 10,
                  })
                }
              />
              Custom Product Commission
            </label>
          </div>
          {form.partner_commission_type === "custom" && (
            <div className="max-w-xs">
              <label className="text-xs font-medium block mb-1">Custom Commission Percentage (%)</label>
              <input
                className="field"
                type="number"
                min="0"
                max="100"
                step="0.01"
                required
                value={form.partner_commission_percentage ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    partner_commission_percentage: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </div>
          )}
          <p className="text-xs opacity-75">
            Effective rate:{" "}
            <strong>
              {form.partner_commission_type === "custom" && form.partner_commission_percentage !== null
                ? `${form.partner_commission_percentage}% (Custom override)`
                : `${form.global_default_commission_rate ?? 10}% (Global default)`}
            </strong>
            {" "}· Est. commission/unit:{" "}
            <strong>
              {formatINR(
                (Number(form.price || 0) *
                  (form.partner_commission_type === "custom" && form.partner_commission_percentage !== null
                    ? Number(form.partner_commission_percentage)
                    : Number(form.global_default_commission_rate ?? 10))) /
                  100
              )}
            </strong>
            . Historical orders keep their original rate snapshot.
          </p>
        </div>

        <div className="md:col-span-2 flex flex-wrap gap-4 text-sm">
          {(
            [
              ["is_active", "Active"],
              ["is_featured", "Featured"],
              ["is_bestseller", "Bestseller"],
              ["is_new_arrival", "New arrival"],
              ["is_festival_special", "Festival"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(form[key])}
                onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>

        <div className="md:col-span-2">
          <button
            className="btn btn-primary disabled:opacity-50"
            type="submit"
            disabled={saving || mediaUploading}
          >
            {mediaUploading
              ? "Waiting for uploads…"
              : saving
                ? "Saving…"
                : "Save changes"}
          </button>
          <p className="text-xs opacity-50 mt-2">
            Use the Inventory page for stock adjustments when you need an audit log entry.
          </p>
        </div>
      </form>

      {/* Multilingual Product Search Aliases (English, Telugu, Hindi, Hinglish, Tinglish) */}
      <div className="card mt-6 space-y-3">
        <div>
          <h2 className="font-semibold text-sm uppercase tracking-wider">
            Search Aliases &amp; Multilingual Keywords (Admin-Only)
          </h2>
          <p className="text-xs opacity-65 mt-0.5">
            Help customers find this product using English, Telugu (జుంకాలు), Hindi (झुमका), Hinglish, Tinglish, or spelling variations. Not shown on the product page.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            className="field flex-1 min-w-[200px]"
            placeholder="e.g. jhumki, జుంకాలు, झुमका, pelli jhumkalu"
            value={newAlias}
            onChange={(e) => setNewAlias(e.target.value)}
          />
          <select
            className="field w-36"
            value={newAliasLang}
            onChange={(e) => setNewAliasLang(e.target.value as typeof newAliasLang)}
          >
            <option value="en">English</option>
            <option value="te">Telugu (తెలుగు)</option>
            <option value="hi">Hindi (हिन्दी)</option>
            <option value="hinglish">Hinglish</option>
            <option value="tinglish">Tinglish</option>
            <option value="other">Other</option>
          </select>
          <button
            type="button"
            disabled={aliasBusy || !newAlias.trim()}
            className="btn btn-primary text-sm"
            onClick={async () => {
              setAliasBusy(true);
              setError("");
              try {
                const created = await api<{ id: string; alias: string; language: string; alias_type: string }>(
                  `/api/search/products/${id}/aliases`,
                  {
                    method: "POST",
                    body: JSON.stringify({ alias: newAlias.trim(), language: newAliasLang }),
                  }
                );
                setAliases((prev) => [created, ...prev]);
                setNewAlias("");
              } catch (err) {
                setError(err instanceof Error ? err.message : "Could not add alias");
              } finally {
                setAliasBusy(false);
              }
            }}
          >
            Add Alias
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {aliases.map((a) => (
            <span
              key={a.id}
              className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs"
              style={{ borderColor: "#e4e0d6", background: "#faf8f3" }}
            >
              <span className="font-medium">{a.alias}</span>
              <span className="opacity-55 uppercase text-[10px]">{a.language}</span>
              <button
                type="button"
                aria-label={`Remove alias ${a.alias}`}
                className="opacity-60 hover:opacity-100"
                onClick={async () => {
                  await api(`/api/search/aliases/${a.id}`, { method: "DELETE" });
                  setAliases((prev) => prev.filter((x) => x.id !== a.id));
                }}
              >
                ×
              </button>
            </span>
          ))}
          {aliases.length === 0 && (
            <p className="text-xs opacity-55">No aliases added yet.</p>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
