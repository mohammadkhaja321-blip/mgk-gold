"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, getToken } from "@/lib/api";

type Collection = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  is_active: boolean;
  sort_order: number;
};

type Product = { id: string; name: string; sku: string };

export default function CollectionsAdminPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Collection[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [productId, setProductId] = useState("");
  const [form, setForm] = useState({
    name: "",
    description: "",
    image_url: "",
  });

  async function load() {
    const [col, prod] = await Promise.all([
      api<{ data: Collection[] }>("/api/collections"),
      api<{ data: Product[] }>("/api/products?pageSize=100"),
    ]);
    setRows(col.data);
    setProducts(prod.data);
    if (!selectedId && col.data[0]) setSelectedId(col.data[0].id);
    if (!productId && prod.data[0]) setProductId(prod.data[0].id);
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
    setError("");
    try {
      await api("/api/collections", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          description: form.description || null,
          image_url: form.image_url || null,
          is_active: true,
        }),
      });
      setForm({ name: "", description: "", image_url: "" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed");
    }
  }

  async function addProduct() {
    if (!selectedId || !productId) return;
    try {
      await api(`/api/collections/${selectedId}/products`, {
        method: "POST",
        body: JSON.stringify({ productId }),
      });
      alert("Product added to collection");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Add failed");
    }
  }

  async function deactivate(id: string) {
    await api(`/api/collections/${id}`, { method: "DELETE" });
    await load();
  }

  return (
    <AdminShell>
      <h1 className="text-2xl font-bold mb-1" style={{ fontFamily: "var(--font-display)" }}>
        Collections
      </h1>
      <p className="text-sm opacity-60 mb-6">
        Merchandising sets shown on the customer storefront.
      </p>

      {error && <p className="badge badge-danger mb-4">{error}</p>}

      <form onSubmit={onCreate} className="card mb-6 grid gap-3 md:grid-cols-3">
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
          <label className="text-sm font-medium">Image URL</label>
          <input
            className="field mt-1"
            value={form.image_url}
            onChange={(e) => setForm({ ...form, image_url: e.target.value })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Description</label>
          <input
            className="field mt-1"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>
        <div className="md:col-span-3">
          <button className="btn btn-primary" type="submit">
            Create collection
          </button>
        </div>
      </form>

      <div className="card mb-6 grid gap-3 md:grid-cols-3">
        <div>
          <label className="text-sm font-medium">Collection</label>
          <select
            className="field mt-1"
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {rows.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-sm font-medium">Product to add</label>
          <select
            className="field mt-1"
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku})
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <button className="btn btn-primary" type="button" onClick={addProduct}>
            Add product
          </button>
        </div>
      </div>

      <div className="card">
        <div className="table-scroll">
          <table className="table min-w-[520px]">
            <thead>
              <tr>
                <th>Name</th>
                <th>Slug</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap">{c.name}</td>
                  <td className="whitespace-nowrap">{c.slug}</td>
                  <td>
                    <span className={`badge ${c.is_active ? "badge-ok" : "badge-muted"}`}>
                      {c.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    {c.is_active && (
                      <button className="btn btn-danger" onClick={() => deactivate(c.id)}>
                        Deactivate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AdminShell>
  );
}
