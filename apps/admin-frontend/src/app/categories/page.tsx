"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, getToken } from "@/lib/api";

type Category = {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  sort_order: number;
  image_url: string | null;
};

export default function CategoriesPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Category[]>([]);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [imageUrl, setImageUrl] = useState("");

  async function load() {
    const res = await api<{ data: Category[] }>("/api/categories");
    setRows(res.data);
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    load().catch((err) => setError(err.message));
  }, [router]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api("/api/categories", {
        method: "POST",
        body: JSON.stringify({
          name,
          image_url: imageUrl || null,
          is_active: true,
        }),
      });
      setName("");
      setImageUrl("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed");
    }
  }

  async function deactivate(id: string) {
    await api(`/api/categories/${id}`, { method: "DELETE" });
    await load();
  }

  return (
    <AdminShell>
      <h1 className="text-2xl font-bold mb-1" style={{ fontFamily: "var(--font-display)" }}>
        Categories
      </h1>
      <p className="text-sm opacity-60 mb-6">Organize the customer catalog.</p>

      {error && <p className="badge badge-danger mb-4">{error}</p>}

      <form onSubmit={onCreate} className="card mb-6 grid gap-3 md:grid-cols-3">
        <div>
          <label className="text-sm font-medium">Name</label>
          <input className="field mt-1" required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="text-sm font-medium">Image URL</label>
          <input className="field mt-1" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} />
        </div>
        <div className="flex items-end">
          <button className="btn btn-primary" type="submit">Add category</button>
        </div>
      </form>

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
