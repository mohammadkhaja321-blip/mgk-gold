"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import MediaGalleryInput, { type MediaItem } from "@/components/MediaGalleryInput";
import { api, formatINR, getToken } from "@/lib/api";

type Product = {
  id: string;
  name: string;
  sku: string;
  price: number;
  stock_quantity: number;
  is_active: boolean;
  is_featured: boolean;
  cloudinary_image?: string | null;
  category?: { name: string } | null;
  net_quantity?: number | null;
  net_quantity_unit?: "g" | "kg" | "pcs" | "pair" | "set" | "ml" | "L" | "other" | null;
  net_quantity_unit_custom?: string | null;
  partner_commission_type?: "default" | "custom";
  partner_commission_percentage?: number | null;
  effective_commission_rate?: number;
  commission_source?: "default" | "custom" | "fixed";
  estimated_commission_rupees?: number;
};

type Category = { id: string; name: string };

const NET_QTY_UNITS = [
  { value: "g", label: "Gram (g)" },
  { value: "kg", label: "Kilogram (kg)" },
  { value: "pcs", label: "Piece (pcs)" },
  { value: "pair", label: "Pair" },
  { value: "set", label: "Set" },
  { value: "ml", label: "Millilitre (ml)" },
  { value: "L", label: "Litre (L)" },
  { value: "other", label: "Other (custom)" },
] as const;

function formatNetQty(p: Product): string {
  if (p.net_quantity === null || p.net_quantity === undefined) return "—";
  const unit = p.net_quantity_unit === "other" ? (p.net_quantity_unit_custom || "unit") : (p.net_quantity_unit || "");
  return `${p.net_quantity}${unit ? ` ${unit}` : ""}`;
}

export default function ProductsPage() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [commissionFilter, setCommissionFilter] = useState<"" | "default" | "custom">("");
  const [netQtyUnitFilter, setNetQtyUnitFilter] = useState("");
  const [globalDefaultRate, setGlobalDefaultRate] = useState<number>(10);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    sku: "",
    price: "",
    stock_quantity: "0",
    amazon_url: "",
    flipkart_url: "",
    category_id: "",
    short_description: "",
    cloudinary_image: "",
    is_featured: false,
    partner_commission_type: "default" as "default" | "custom",
    partner_commission_percentage: "",
    net_quantity: "",
    net_quantity_unit: "" as "" | "g" | "kg" | "pcs" | "pair" | "set" | "ml" | "L" | "other",
    net_quantity_unit_custom: "",
  });
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [quickCatName, setQuickCatName] = useState("");
  const [quickCatOpen, setQuickCatOpen] = useState(false);
  const [quickCatBusy, setQuickCatBusy] = useState(false);

  async function removeCategoryFromProduct(productId: string) {
    setError("");
    try {
      await api(`/api/products/${productId}`, {
        method: "PATCH",
        body: JSON.stringify({ category_id: null }),
      });
      setProducts((prev) =>
        prev.map((p) => (p.id === productId ? { ...p, category: null } : p))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove category from product");
    }
  }

  async function handleQuickDeleteCategory(catId: string) {
    const cat = categories.find((c) => c.id === catId);
    if (!cat) return;
    if (!confirm(`Remove category "${cat.name}"? Products using it will become Uncategorized.`)) return;
    setError("");
    try {
      await api(`/api/categories/${catId}?mode=delete&reassignTo=none`, { method: "DELETE" });
      setCategories((prev) => prev.filter((c) => c.id !== catId));
      setForm((f) => (f.category_id === catId ? { ...f, category_id: "" } : f));
      setProducts((prev) =>
        prev.map((p) => (p.category?.name === cat.name ? { ...p, category: null } : p))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove category");
    }
  }

  async function handleQuickCreateCategory() {
    const clean = quickCatName.trim();
    if (!clean || quickCatBusy) return;
    setQuickCatBusy(true);
    setError("");
    try {
      const created = await api<Category>("/api/categories", {
        method: "POST",
        body: JSON.stringify({ name: clean, is_active: true, is_visible: true }),
      });
      setCategories((prev) => [...prev, created]);
      setForm((f) => ({ ...f, category_id: created.id }));
      setQuickCatName("");
      setQuickCatOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create category");
    } finally {
      setQuickCatBusy(false);
    }
  }

  async function load(filterOverride?: "" | "default" | "custom", unitOverride?: string) {
    const cf = filterOverride !== undefined ? filterOverride : commissionFilter;
    const uf = unitOverride !== undefined ? unitOverride : netQtyUnitFilter;
    const [prodRes, catRes] = await Promise.all([
      api<{ data: Product[]; globalDefaultCommissionRate?: number }>(
        `/api/products?search=${encodeURIComponent(search)}${cf ? `&commissionType=${cf}` : ""}${uf ? `&netQuantityUnit=${encodeURIComponent(uf)}` : ""}`
      ),
      api<{ data: Category[] }>("/api/categories"),
    ]);
    setProducts(prodRes.data);
    setCategories(catRes.data);
    if (typeof prodRes.globalDefaultCommissionRate === "number") {
      setGlobalDefaultRate(prodRes.globalDefaultCommissionRate);
    }
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (mediaUploading || creating) return;
    setCreating(true);
    setError("");
    if (form.partner_commission_type === "custom") {
      const pct = Number(form.partner_commission_percentage);
      if (form.partner_commission_percentage === "" || !Number.isFinite(pct) || pct < 0 || pct > 100) {
        setError("Enter a valid custom commission percentage between 0 and 100.");
        setCreating(false);
        return;
      }
    }
    try {
      const primaryImage =
        mediaItems.find((i) => i.is_primary && i.media_type === "image") ||
        mediaItems.find((i) => i.media_type === "image");
      const product = await api<{ id: string }>("/api/products", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          sku: form.sku,
          price: Number(form.price),
          stock_quantity: Number(form.stock_quantity),
          amazon_url: form.amazon_url || null,
          flipkart_url: form.flipkart_url || null,
          category_id: form.category_id || null,
          short_description: form.short_description || null,
          cloudinary_image: primaryImage?.url || form.cloudinary_image || null,
          cloudinary_public_id: primaryImage?.public_id || null,
          is_featured: form.is_featured,
          is_active: true,
          partner_commission_type: form.partner_commission_type,
          partner_commission_percentage:
            form.partner_commission_type === "custom"
              ? Number(form.partner_commission_percentage)
              : null,
          net_quantity: form.net_quantity === "" ? null : Number(form.net_quantity),
          net_quantity_unit: form.net_quantity_unit || null,
          net_quantity_unit_custom:
            form.net_quantity_unit === "other" ? form.net_quantity_unit_custom.trim() || null : null,
        }),
      });

      // Save media gallery if any items
      if (mediaItems.length > 0) {
        await api(`/api/products/${product.id}/media`, {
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
      }

      setShowForm(false);
      setForm({
        name: "",
        sku: "",
        price: "",
        stock_quantity: "0",
        amazon_url: "",
        flipkart_url: "",
        category_id: "",
        short_description: "",
        cloudinary_image: "",
        is_featured: false,
        partner_commission_type: "default",
        partner_commission_percentage: "",
        net_quantity: "",
        net_quantity_unit: "",
        net_quantity_unit_custom: "",
      });
      setMediaItems([]);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed");
    } finally {
      setCreating(false);
    }
  }

  async function softDelete(id: string) {
    if (!confirm("Deactivate this product?")) return;
    await api(`/api/products/${id}`, { method: "DELETE" });
    await load();
  }

  return (
    <AdminShell>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Products
          </h1>
          <p className="text-sm opacity-60">Create and manage catalog items.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Close form" : "Add product"}
        </button>
      </div>

      {error && <p className="badge badge-danger mb-4">{error}</p>}

      {showForm && (
        <form onSubmit={onCreate} className="card mb-6 grid gap-3 md:grid-cols-2">
          <div>
            <label className="text-sm font-medium">Name</label>
            <input className="field mt-1" required value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="text-sm font-medium">SKU</label>
            <input className="field mt-1" required value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })} />
          </div>
          <div>
            <label className="text-sm font-medium">Price (₹)</label>
            <input className="field mt-1" type="number" min="0" required value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </div>
          <div>
            <label className="text-sm font-medium">Initial stock</label>
            <input className="field mt-1" type="number" min="0" value={form.stock_quantity}
              onChange={(e) => setForm({ ...form, stock_quantity: e.target.value })} />
          </div>
          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-sm font-medium">Category</label>
              <div className="flex items-center gap-3">
                {form.category_id && (
                  <button
                    type="button"
                    className="text-xs font-semibold underline text-[#b42318] opacity-85 hover:opacity-100"
                    onClick={() => handleQuickDeleteCategory(form.category_id)}
                  >
                    Remove category
                  </button>
                )}
                <button
                  type="button"
                  className="text-xs font-semibold underline opacity-80 hover:opacity-100"
                  onClick={() => setQuickCatOpen((v) => !v)}
                >
                  {quickCatOpen ? "Cancel" : "+ New category"}
                </button>
              </div>
            </div>
            <select className="field mt-1" value={form.category_id}
              onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">Uncategorized</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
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
                  disabled={quickCatBusy}
                  onClick={handleQuickCreateCategory}
                  className="btn btn-primary text-xs py-1.5 px-3"
                >
                  {quickCatBusy ? "…" : "Add"}
                </button>
              </div>
            )}
          </div>
          <div>
            <label className="text-sm font-medium">Amazon link</label>
            <input className="field mt-1" type="url" value={form.amazon_url}
              onChange={(e) => setForm({ ...form, amazon_url: e.target.value })}
              placeholder="https://www.amazon.in/..." />
          </div>
          <div>
            <label className="text-sm font-medium">Flipkart link</label>
            <input className="field mt-1" type="url" value={form.flipkart_url}
              onChange={(e) => setForm({ ...form, flipkart_url: e.target.value })}
              placeholder="https://www.flipkart.com/..." />
          </div>
          <div className="md:col-span-2">
            <MediaGalleryInput
              items={mediaItems}
              onChange={setMediaItems}
              onUploadingChange={setMediaUploading}
              max={10}
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-sm font-medium">Short description</label>
            <input className="field mt-1" value={form.short_description}
              onChange={(e) => setForm({ ...form, short_description: e.target.value })} />
          </div>
          <div className="md:col-span-2 rounded-xl border p-4 space-y-3" style={{ borderColor: "#d5dae2", background: "#f6f7f8" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider">Internal Product Information (Admin-Only)</span>
              <span className="badge badge-muted">Hidden from customers</span>
            </div>
            <p className="text-xs opacity-70">
              Separate from inventory stock quantity and packed courier parcel weight. Never returned on customer APIs or storefront pages.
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
                  value={form.net_quantity}
                  onChange={(e) => setForm({ ...form, net_quantity: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-medium block mb-1">Net Quantity Unit</label>
                <select
                  className="field"
                  value={form.net_quantity_unit}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      net_quantity_unit: e.target.value as typeof form.net_quantity_unit,
                    })
                  }
                >
                  <option value="">Not specified</option>
                  {NET_QTY_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>{u.label}</option>
                  ))}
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
                    value={form.net_quantity_unit_custom}
                    onChange={(e) => setForm({ ...form, net_quantity_unit_custom: e.target.value })}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="md:col-span-2 rounded-xl border p-4 space-y-3" style={{ borderColor: "#e4e0d6", background: "#faf8f3" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider">Partner Commission Configuration</span>
              <span className="text-xs opacity-70">Global default: {globalDefaultRate}%</span>
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="create-comm-mode"
                  checked={form.partner_commission_type === "default"}
                  onChange={() => setForm({ ...form, partner_commission_type: "default", partner_commission_percentage: "" })}
                />
                Use Default Partner Commission ({globalDefaultRate}%)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="create-comm-mode"
                  checked={form.partner_commission_type === "custom"}
                  onChange={() => setForm({ ...form, partner_commission_type: "custom" })}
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
                  placeholder="e.g. 8"
                  value={form.partner_commission_percentage}
                  onChange={(e) => setForm({ ...form, partner_commission_percentage: e.target.value })}
                />
              </div>
            )}
            <p className="text-xs opacity-75">
              Effective rate:{" "}
              <strong>
                {form.partner_commission_type === "custom" && form.partner_commission_percentage !== ""
                  ? `${form.partner_commission_percentage}% (Custom override)`
                  : `${globalDefaultRate}% (Global default)`}
              </strong>
              {Number(form.price) > 0 && (
                <>
                  {" "}· Est. commission/unit:{" "}
                  <strong>
                    {formatINR(
                      (Number(form.price) *
                        (form.partner_commission_type === "custom" && form.partner_commission_percentage !== ""
                          ? Number(form.partner_commission_percentage)
                          : globalDefaultRate)) /
                        100
                    )}
                  </strong>
                </>
              )}
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_featured}
              onChange={(e) => setForm({ ...form, is_featured: e.target.checked })} />
            Featured on storefront
          </label>
          <div className="md:col-span-2">
            <button
              className="btn btn-primary disabled:opacity-50"
              type="submit"
              disabled={creating || mediaUploading}
            >
              {mediaUploading
                ? "Waiting for uploads…"
                : creating
                  ? "Saving…"
                  : "Save product"}
            </button>
          </div>
        </form>
      )}

      <div className="card">
        <div className="flex flex-wrap gap-2 mb-4">
          <input
            className="field flex-1 min-w-[200px]"
            placeholder="Search name or SKU…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="field w-full sm:w-44"
            value={commissionFilter}
            onChange={(e) => {
              const next = e.target.value as "" | "default" | "custom";
              setCommissionFilter(next);
              load(next).catch((err) => setError(err.message));
            }}
          >
            <option value="">All commissions</option>
            <option value="default">Default rate only</option>
            <option value="custom">Custom override only</option>
          </select>
          <select
            className="field w-full sm:w-44"
            value={netQtyUnitFilter}
            onChange={(e) => {
              const next = e.target.value;
              setNetQtyUnitFilter(next);
              load(undefined, next).catch((err) => setError(err.message));
            }}
          >
            <option value="">All net units</option>
            {NET_QTY_UNITS.map((u) => (
              <option key={u.value} value={u.value}>{u.label}</option>
            ))}
          </select>
          <button className="btn btn-ghost" onClick={() => load().catch((e) => setError(e.message))}>
            Search
          </button>
        </div>

        <div className="table-scroll">
        <table className="table min-w-[820px]">
          <thead>
            <tr>
              <th>Name</th>
              <th>SKU</th>
              <th>Category</th>
              <th>Price</th>
              <th>Net Qty (Internal)</th>
              <th>Partner Comm.</th>
              <th>Stock</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td>
                  <div className="flex items-center gap-2.5">
                    {p.cloudinary_image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.cloudinary_image}
                        alt=""
                        className="w-9 h-9 rounded-md object-cover border border-black/10 flex-shrink-0"
                      />
                    ) : null}
                    <span>{p.name}</span>
                  </div>
                </td>
                <td>{p.sku}</td>
                <td>
                  {p.category?.name ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span>{p.category.name}</span>
                      <button
                        type="button"
                        title={`Remove "${p.category.name}" from this product`}
                        aria-label={`Remove ${p.category.name} category from ${p.name}`}
                        onClick={() => removeCategoryFromProduct(p.id)}
                        className="text-xs leading-none px-1.5 py-0.5 rounded border border-[#fecdca] bg-[#fef3f2] text-[#b42318] hover:bg-[#fee4e2]"
                      >
                        ×
                      </button>
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{formatINR(Number(p.price))}</td>
                <td className="whitespace-nowrap text-xs font-medium opacity-80">{formatNetQty(p)}</td>
                <td>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-semibold">
                      {p.effective_commission_rate ?? globalDefaultRate}%
                    </span>
                    <span
                      className={`badge ${p.commission_source === "custom" ? "badge-warn" : "badge-muted"}`}
                      style={{ width: "fit-content" }}
                    >
                      {p.commission_source === "custom" ? "Custom" : "Default"}
                    </span>
                  </div>
                </td>
                <td>{p.stock_quantity}</td>
                <td>
                  <span className={`badge ${p.is_active ? "badge-ok" : "badge-muted"}`}>
                    {p.is_active ? "Active" : "Inactive"}
                  </span>
                </td>
                <td>
                  <div className="flex gap-2">
                    <Link href={`/products/${p.id}`} className="btn btn-ghost">
                      Edit
                    </Link>
                    <button className="btn btn-danger" onClick={() => softDelete(p.id)}>
                      Deactivate
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {products.length === 0 && (
              <tr>
                <td colSpan={9} className="opacity-50">No products yet — add your first item.</td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
    </AdminShell>
  );
}
