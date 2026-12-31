"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Edit3, Eye, EyeOff, Plus, Trash2, Archive } from "lucide-react";
import AdminShell from "@/components/AdminShell";
import { api, getToken } from "@/lib/api";

type Category = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  banner_url?: string | null;
  parent_id: string | null;
  sort_order: number;
  is_active: boolean;
  is_visible?: boolean;
  is_featured?: boolean;
  is_archived?: boolean;
  show_in_nav?: boolean;
  seo_title?: string | null;
  seo_description?: string | null;
  product_count?: number;
  active_product_count?: number;
  effective_visible?: boolean;
  hidden_reason?: string | null;
};

const EMPTY_FORM = {
  name: "",
  slug: "",
  description: "",
  image_url: "",
  banner_url: "",
  parent_id: "",
  seo_title: "",
  seo_description: "",
  is_active: true,
  is_visible: true,
  is_featured: false,
  show_in_nav: true,
};

export default function CategoriesPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Category[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [reassignTo, setReassignTo] = useState("");
  const [removingUnused, setRemovingUnused] = useState(false);

  const unusedCount = rows.filter((r) => (r.product_count ?? 0) === 0).length;

  async function load(withArchived = includeArchived) {
    const res = await api<{ data: Category[] }>(
      `/api/categories${withArchived ? "?includeArchived=true" : ""}`
    );
    setRows(res.data || []);
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
    setError("");
  }

  function openEdit(cat: Category) {
    setEditingId(cat.id);
    setForm({
      name: cat.name,
      slug: cat.slug,
      description: cat.description || "",
      image_url: cat.image_url || "",
      banner_url: cat.banner_url || "",
      parent_id: cat.parent_id || "",
      seo_title: cat.seo_title || "",
      seo_description: cat.seo_description || "",
      is_active: cat.is_active,
      is_visible: cat.is_visible !== false,
      is_featured: Boolean(cat.is_featured),
      show_in_nav: cat.show_in_nav !== false,
    });
    setShowForm(true);
    setError("");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    const payload = {
      name: form.name.trim(),
      ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
      description: form.description.trim() || null,
      image_url: form.image_url.trim() || null,
      banner_url: form.banner_url.trim() || null,
      parent_id: form.parent_id || null,
      seo_title: form.seo_title.trim() || null,
      seo_description: form.seo_description.trim() || null,
      is_active: form.is_active,
      is_visible: form.is_visible,
      is_featured: form.is_featured,
      show_in_nav: form.show_in_nav,
    };
    try {
      if (editingId) {
        await api(`/api/categories/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        setNotice("Category updated.");
      } else {
        await api("/api/categories", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setNotice("Category created — immediately available in product forms.");
      }
      setShowForm(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    }
  }

  async function toggleVisibility(cat: Category) {
    setError("");
    try {
      await api(`/api/categories/${cat.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_visible: !(cat.is_visible !== false) }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update visibility");
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const next = [...rows];
    const swap = index + dir;
    if (swap < 0 || swap >= next.length) return;
    [next[index], next[swap]] = [next[swap], next[index]];
    setRows(next);
    try {
      await api("/api/categories/reorder", {
        method: "POST",
        body: JSON.stringify({ orderedIds: next.map((r) => r.id) }),
      });
      setNotice("Category order saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reorder failed");
      await load();
    }
  }

  async function archiveCategory(cat: Category) {
    setError("");
    try {
      await api(`/api/categories/${cat.id}?mode=archive`, { method: "DELETE" });
      setNotice(`Archived "${cat.name}". Historical associations preserved.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Archive failed");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setError("");
    try {
      const qs = reassignTo ? `?mode=delete&reassignTo=${encodeURIComponent(reassignTo)}` : "?mode=delete";
      const res = await api<{ reassigned?: number; unassigned?: number }>(
        `/api/categories/${deleteTarget.id}${qs}`,
        { method: "DELETE" }
      );
      if (res.unassigned && res.unassigned > 0) {
        setNotice(`Removed "${deleteTarget.name}" and set ${res.unassigned} product(s) to Uncategorized.`);
      } else if (res.reassigned && res.reassigned > 0) {
        setNotice(`Removed "${deleteTarget.name}" and moved ${res.reassigned} product(s).`);
      } else {
        setNotice(`Removed "${deleteTarget.name}".`);
      }
      setDeleteTarget(null);
      setReassignTo("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  async function removeUnusedCategories() {
    if (unusedCount === 0 || removingUnused) return;
    if (!confirm(`Permanently remove ${unusedCount} unused category(ies) with 0 products?`)) return;
    setRemovingUnused(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ deletedCount: number; deletedNames?: string[] }>(
        "/api/categories/remove-unused",
        { method: "POST", body: JSON.stringify({}) }
      );
      setNotice(
        res.deletedCount > 0
          ? `Removed ${res.deletedCount} unused category(ies): ${(res.deletedNames || []).join(", ")}.`
          : "No unused categories found."
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove unused categories");
    } finally {
      setRemovingUnused(false);
    }
  }

  return (
    <AdminShell>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Categories
          </h1>
          <p className="text-sm opacity-60">
            Effective customer visibility = Active AND Visible AND Not Archived AND has active products.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => {
                setIncludeArchived(e.target.checked);
                load(e.target.checked).catch((err) => setError(err.message));
              }}
            />
            Show archived
          </label>
          {unusedCount > 0 && (
            <button
              type="button"
              className="btn btn-danger text-sm"
              disabled={removingUnused}
              onClick={removeUnusedCategories}
            >
              <Trash2 size={15} /> {removingUnused ? "Removing…" : `Remove Unused (${unusedCount})`}
            </button>
          )}
          <button type="button" className="btn btn-primary text-sm" onClick={openCreate}>
            <Plus size={15} /> New Category
          </button>
        </div>
      </div>

      {notice && <div className="card py-2 px-4 mb-4 text-sm" style={{ background: "#ecfdf3", borderColor: "#abefc6", color: "var(--color-success)" }}>{notice}</div>}
      {error && <div className="card py-2 px-4 mb-4 text-sm" style={{ background: "#fef3f2", borderColor: "#fecdca", color: "var(--color-danger)" }}>{error}</div>}

      {showForm && (
        <form onSubmit={onSubmit} className="card mb-6 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2 font-semibold text-sm">
            {editingId ? "Edit Category" : "Create New Category"}
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">Name *</label>
            <input className="field" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">Slug (auto if blank)</label>
            <input className="field" placeholder="e.g. temple-earrings" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">Thumbnail Image URL</label>
            <input className="field" value={form.image_url} onChange={(e) => setForm({ ...form, image_url: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">Banner Image URL</label>
            <input className="field" value={form.banner_url} onChange={(e) => setForm({ ...form, banner_url: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">Parent Category (optional)</label>
            <select className="field" value={form.parent_id} onChange={(e) => setForm({ ...form, parent_id: e.target.value })}>
              <option value="">None (top-level)</option>
              {rows.filter((r) => r.id !== editingId).map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium block mb-1">SEO Title</label>
            <input className="field" value={form.seo_title} onChange={(e) => setForm({ ...form, seo_title: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-medium block mb-1">Description</label>
            <textarea className="field min-h-[70px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-medium block mb-1">SEO Description</label>
            <input className="field" value={form.seo_description} onChange={(e) => setForm({ ...form, seo_description: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex flex-wrap gap-4 text-xs">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.is_visible} onChange={(e) => setForm({ ...form, is_visible: e.target.checked })} /> Visible to customers (manual)</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.is_featured} onChange={(e) => setForm({ ...form, is_featured: e.target.checked })} /> Featured</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.show_in_nav} onChange={(e) => setForm({ ...form, show_in_nav: e.target.checked })} /> Show in navigation</label>
          </div>
          <div className="sm:col-span-2 flex gap-2">
            <button className="btn btn-primary text-sm" type="submit">{editingId ? "Save Changes" : "Create Category"}</button>
            <button className="btn btn-ghost text-sm" type="button" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card">
        <div className="table-scroll">
          <table className="table min-w-[780px]">
            <thead>
              <tr>
                <th>Order</th>
                <th>Category</th>
                <th>Products</th>
                <th>Manual</th>
                <th>Customer Visibility</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c, idx) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      <button type="button" className="btn btn-ghost p-1" aria-label="Move up" disabled={idx === 0} onClick={() => move(idx, -1)}>
                        <ArrowUp size={13} />
                      </button>
                      <button type="button" className="btn btn-ghost p-1" aria-label="Move down" disabled={idx === rows.length - 1} onClick={() => move(idx, 1)}>
                        <ArrowDown size={13} />
                      </button>
                    </div>
                  </td>
                  <td>
                    <div className="font-medium flex items-center gap-2">
                      {c.image_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.image_url} alt="" className="w-8 h-8 rounded object-cover border border-black/10" />
                      )}
                      <div>
                        <div>{c.name} {c.is_featured && <span className="badge badge-warn ml-1">Featured</span>}</div>
                        <div className="text-xs opacity-55 font-mono">/{c.slug}</div>
                      </div>
                    </div>
                  </td>
                  <td className="text-xs whitespace-nowrap">
                    <strong>{c.active_product_count ?? 0}</strong> active / {c.product_count ?? 0} total
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost text-xs py-1 px-2"
                      onClick={() => toggleVisibility(c)}
                    >
                      {c.is_visible !== false ? <><Eye size={13} /> Shown</> : <><EyeOff size={13} /> Hidden</>}
                    </button>
                  </td>
                  <td>
                    {c.effective_visible ? (
                      <span className="badge badge-ok">Live on site</span>
                    ) : (
                      <span className="badge badge-muted">{c.hidden_reason || "Hidden"}</span>
                    )}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => openEdit(c)}>
                        <Edit3 size={13} /> Edit
                      </button>
                      {!c.is_archived && (
                        <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => archiveCategory(c)}>
                          <Archive size={13} /> Archive
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-danger text-xs py-1 px-2"
                        onClick={() => {
                          setDeleteTarget(c);
                          setReassignTo((c.product_count || 0) > 0 ? "none" : "");
                        }}
                      >
                        <Trash2 size={13} /> Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={6} className="opacity-55 text-sm">No categories found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="card w-full max-w-md space-y-3">
            <h3 className="font-bold text-lg">Delete &ldquo;{deleteTarget.name}&rdquo;?</h3>
            {(deleteTarget.product_count || 0) > 0 ? (
              <div className="space-y-2 text-xs">
                <p>
                  <strong>{deleteTarget.product_count} product(s)</strong> reference this category.
                  Choose a category to reassign them to, or cancel and archive instead.
                </p>
                <select className="field" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
                  <option value="none">Unassign products (leave as Uncategorized)</option>
                  {rows.filter((r) => r.id !== deleteTarget.id && !r.is_archived).map((r) => (
                    <option key={r.id} value={r.id}>Move to: {r.name}</option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="text-xs opacity-75">No products reference this category. It can be deleted safely.</p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost text-sm" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-danger text-sm"
                disabled={(deleteTarget.product_count || 0) > 0 && !reassignTo}
                onClick={confirmDelete}
              >
                {(deleteTarget.product_count || 0) > 0 && reassignTo === "none"
                  ? "Unassign & Remove"
                  : "Confirm Remove"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
