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
};

type Category = { id: string; name: string };

export default function ProductsPage() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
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
  });
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [creating, setCreating] = useState(false);

  async function load() {
    const [prodRes, catRes] = await Promise.all([
      api<{ data: Product[] }>(`/api/products?search=${encodeURIComponent(search)}`),
      api<{ data: Category[] }>("/api/categories"),
    ]);
    setProducts(prodRes.data);
    setCategories(catRes.data);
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
            <label className="text-sm font-medium">Category</label>
            <select className="field mt-1" value={form.category_id}
              onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">Uncategorized</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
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
        <div className="flex gap-2 mb-4">
          <input
            className="field"
            placeholder="Search name or SKU…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="btn btn-ghost" onClick={() => load().catch((e) => setError(e.message))}>
            Search
          </button>
        </div>

        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>SKU</th>
              <th>Category</th>
              <th>Price</th>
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
                <td>{p.category?.name || "—"}</td>
                <td>{formatINR(Number(p.price))}</td>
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
                <td colSpan={7} className="opacity-50">No products yet — add your first item.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
