import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

const PURGE_KEYS = [
  "addresses",
  "cart",
  "wishlist",
  "orders",
  "reviews",
  "inventory_log",
] as const;

type PurgeKey = (typeof PURGE_KEYS)[number];

function prettyBytes(n: number) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

async function estimateFromCounts(userId: string) {
  const service = createServiceClient();

  const [
    profile,
    addresses,
    carts,
    wishlists,
    orders,
    reviews,
    inventoryLog,
  ] = await Promise.all([
    service.from("profiles").select("*").eq("id", userId).maybeSingle(),
    service.from("addresses").select("id", { count: "exact", head: true }).eq("user_id", userId),
    service.from("carts").select("id").eq("user_id", userId).maybeSingle(),
    service.from("wishlists").select("id").eq("user_id", userId).maybeSingle(),
    service.from("orders").select("id", { count: "exact", head: true }).eq("user_id", userId),
    service.from("reviews").select("id", { count: "exact", head: true }).eq("user_id", userId),
    service.from("inventory_log").select("id", { count: "exact", head: true }).eq("created_by", userId),
  ]);

  let cartItemCount = 0;
  if (carts.data?.id) {
    const { count } = await service
      .from("cart_items")
      .select("id", { count: "exact", head: true })
      .eq("cart_id", carts.data.id);
    cartItemCount = count || 0;
  }

  let wishItemCount = 0;
  if (wishlists.data?.id) {
    const { count } = await service
      .from("wishlist_items")
      .select("id", { count: "exact", head: true })
      .eq("wishlist_id", wishlists.data.id);
    wishItemCount = count || 0;
  }

  let orderItemCount = 0;
  const { data: orderRows } = await service
    .from("orders")
    .select("id")
    .eq("user_id", userId);
  if (orderRows?.length) {
    const { count } = await service
      .from("order_items")
      .select("id", { count: "exact", head: true })
      .in(
        "order_id",
        orderRows.map((o) => o.id)
      );
    orderItemCount = count || 0;
  }

  // Rough averages when SQL RPC is not installed yet
  const AVG = {
    profile: 400,
    address: 350,
    cart: 120,
    cart_item: 100,
    wishlist: 120,
    wishlist_item: 80,
    order: 600,
    order_item: 250,
    review: 300,
    inventory_log: 200,
  };

  const buckets = [
    {
      key: "profile",
      label: "Profile",
      rows: profile.data ? 1 : 0,
      bytes: profile.data ? AVG.profile : 0,
      deletable: false,
      clearable_fields: ["full_name", "phone", "avatar_url", "email"],
    },
    {
      key: "addresses",
      label: "Addresses",
      rows: addresses.count || 0,
      bytes: (addresses.count || 0) * AVG.address,
      deletable: true,
    },
    {
      key: "cart",
      label: "Cart + items",
      rows: (carts.data ? 1 : 0) + cartItemCount,
      bytes: (carts.data ? AVG.cart : 0) + cartItemCount * AVG.cart_item,
      deletable: true,
    },
    {
      key: "wishlist",
      label: "Wishlist + items",
      rows: (wishlists.data ? 1 : 0) + wishItemCount,
      bytes:
        (wishlists.data ? AVG.wishlist : 0) + wishItemCount * AVG.wishlist_item,
      deletable: true,
    },
    {
      key: "orders",
      label: "Orders + line items",
      rows: (orders.count || 0) + orderItemCount,
      bytes: (orders.count || 0) * AVG.order + orderItemCount * AVG.order_item,
      deletable: true,
      warning: "Deletes purchase history permanently",
    },
    {
      key: "reviews",
      label: "Reviews",
      rows: reviews.count || 0,
      bytes: (reviews.count || 0) * AVG.review,
      deletable: true,
    },
    {
      key: "inventory_log",
      label: "Inventory log (as actor)",
      rows: inventoryLog.count || 0,
      bytes: (inventoryLog.count || 0) * AVG.inventory_log,
      deletable: true,
      note: "Nulls created_by; keeps stock audit rows",
    },
  ];

  const total_bytes = buckets.reduce((s, b) => s + b.bytes, 0);
  return {
    user_id: userId,
    total_bytes,
    buckets,
    estimate: true as const,
    profile: profile.data,
  };
}

router.get("/storage", requireAdmin, async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service.rpc("admin_storage_overview");
    if (!error && data) {
      return res.json({ ...data, source: "rpc" });
    }

    // Fallback without RPC: row counts only
    const tables = [
      "profiles",
      "addresses",
      "orders",
      "order_items",
      "products",
      "cart_items",
      "wishlist_items",
      "reviews",
      "inventory_log",
      "categories",
      "collections",
    ];
    const counts = await Promise.all(
      tables.map(async (table) => {
        const { count } = await service
          .from(table)
          .select("id", { count: "exact", head: true });
        return { table, estimated_rows: count || 0 };
      })
    );

    res.json({
      database_bytes: null,
      database_pretty: null,
      plan_limit_bytes: 536870912,
      plan_limit_pretty: "512 MB",
      tables: counts,
      source: "fallback",
      warning:
        error?.message ||
        "Run database/migrations/admin_customer_tools.sql in Supabase for exact DB sizes.",
    });
  } catch (err) {
    next(err);
  }
});

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const search = String(req.query.search || "").trim().toLowerCase();
    const service = createServiceClient();

    const { data: rpcData, error: rpcError } = await service.rpc(
      "admin_users_storage_summary"
    );

    if (!rpcError && Array.isArray(rpcData)) {
      let rows = rpcData as Array<Record<string, unknown>>;
      if (search) {
        rows = rows.filter((r) => {
          const email = String(r.email || "").toLowerCase();
          const name = String(r.full_name || "").toLowerCase();
          return email.includes(search) || name.includes(search);
        });
      }
      return res.json({
        data: rows.map((r) => ({
          ...r,
          approx_pretty: prettyBytes(Number(r.approx_bytes) || 0),
        })),
        source: "rpc",
      });
    }

    let query = service
      .from("profiles")
      .select("id, email, full_name, role, phone, created_at")
      .order("created_at", { ascending: false })
      .limit(200);

    if (search) {
      query = query.or(`email.ilike.%${search}%,full_name.ilike.%${search}%`);
    }

    const { data: profiles, error } = await query;
    if (error) return res.status(500).json({ error: error.message });

    const enriched = await Promise.all(
      (profiles || []).map(async (p) => {
        const est = await estimateFromCounts(p.id);
        return {
          ...p,
          approx_bytes: est.total_bytes,
          approx_pretty: prettyBytes(est.total_bytes),
          orders_count:
            est.buckets.find((b) => b.key === "orders")?.rows || 0,
          addresses_count:
            est.buckets.find((b) => b.key === "addresses")?.rows || 0,
          reviews_count:
            est.buckets.find((b) => b.key === "reviews")?.rows || 0,
        };
      })
    );

    enriched.sort((a, b) => b.approx_bytes - a.approx_bytes);

    res.json({
      data: enriched,
      source: "fallback",
      warning:
        rpcError?.message ||
        "Run database/migrations/admin_customer_tools.sql for exact byte sizes.",
    });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireAdmin, async (req, res, next) => {
  try {
    const id = req.params.id;
    const service = createServiceClient();

    const { data: profile, error } = await service
      .from("profiles")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!profile) return res.status(404).json({ error: "User not found" });

    const { data: rpcBreakdown, error: rpcError } = await service.rpc(
      "admin_user_storage_breakdown",
      { p_user_id: id }
    );

    if (!rpcError && rpcBreakdown) {
      return res.json({
        profile,
        breakdown: {
          ...rpcBreakdown,
          total_pretty: prettyBytes(Number(rpcBreakdown.total_bytes) || 0),
          buckets: (rpcBreakdown.buckets || []).map(
            (b: { bytes?: number }) => ({
              ...b,
              pretty: prettyBytes(Number(b.bytes) || 0),
            })
          ),
        },
        source: "rpc",
      });
    }

    const est = await estimateFromCounts(id);
    res.json({
      profile,
      breakdown: {
        ...est,
        total_pretty: prettyBytes(est.total_bytes),
        buckets: est.buckets.map((b) => ({
          ...b,
          pretty: prettyBytes(b.bytes),
        })),
      },
      source: "fallback",
      warning:
        rpcError?.message ||
        "Run database/migrations/admin_customer_tools.sql for exact byte sizes.",
    });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/purge", requireAdmin, async (req, res, next) => {
  try {
    const id = req.params.id;
    const body = z
      .object({
        delete: z
          .array(z.enum(PURGE_KEYS))
          .default([]),
        clearProfileFields: z
          .array(z.enum(["full_name", "phone", "avatar_url", "email"]))
          .default([]),
        deleteAccount: z.boolean().default(false),
        confirm: z.string().optional(),
      })
      .parse(req.body);

    if (req.user?.id === id && body.deleteAccount) {
      return res.status(400).json({ error: "You cannot delete your own admin account." });
    }

    if (body.deleteAccount && body.confirm !== "DELETE") {
      return res.status(400).json({
        error: 'Type confirm: "DELETE" to permanently remove the auth account.',
      });
    }

    if (
      body.delete.length === 0 &&
      body.clearProfileFields.length === 0 &&
      !body.deleteAccount
    ) {
      return res.status(400).json({ error: "Nothing selected to delete or clear." });
    }

    const service = createServiceClient();
    const { data: profile } = await service
      .from("profiles")
      .select("id, role, email")
      .eq("id", id)
      .maybeSingle();

    if (!profile) return res.status(404).json({ error: "User not found" });

    if (body.deleteAccount && (profile.role === "admin" || profile.role === "manager")) {
      if (req.user?.role !== "admin") {
        return res.status(403).json({ error: "Only admins can delete admin/manager accounts." });
      }
    }

    const actions: string[] = [];
    const toDelete = new Set<PurgeKey>(body.delete);

    // Full account wipe implies cleaning blockers first
    if (body.deleteAccount) {
      toDelete.add("addresses");
      toDelete.add("cart");
      toDelete.add("wishlist");
      toDelete.add("orders");
      toDelete.add("reviews");
      toDelete.add("inventory_log");
    }

    if (toDelete.has("addresses")) {
      const { error } = await service.from("addresses").delete().eq("user_id", id);
      if (error) return res.status(500).json({ error: `addresses: ${error.message}` });
      actions.push("Deleted addresses");
    }

    if (toDelete.has("cart")) {
      const { data: cart } = await service
        .from("carts")
        .select("id")
        .eq("user_id", id)
        .maybeSingle();
      if (cart?.id) {
        await service.from("cart_items").delete().eq("cart_id", cart.id);
        const { error } = await service.from("carts").delete().eq("id", cart.id);
        if (error) return res.status(500).json({ error: `cart: ${error.message}` });
      }
      actions.push("Deleted cart");
    }

    if (toDelete.has("wishlist")) {
      const { data: wish } = await service
        .from("wishlists")
        .select("id")
        .eq("user_id", id)
        .maybeSingle();
      if (wish?.id) {
        await service.from("wishlist_items").delete().eq("wishlist_id", wish.id);
        const { error } = await service.from("wishlists").delete().eq("id", wish.id);
        if (error) return res.status(500).json({ error: `wishlist: ${error.message}` });
      }
      actions.push("Deleted wishlist");
    }

    if (toDelete.has("orders")) {
      const { data: orders } = await service.from("orders").select("id").eq("user_id", id);
      const ids = (orders || []).map((o) => o.id);
      if (ids.length) {
        await service.from("order_items").delete().in("order_id", ids);
        const { error } = await service.from("orders").delete().in("id", ids);
        if (error) return res.status(500).json({ error: `orders: ${error.message}` });
      }
      actions.push(`Deleted ${ids.length} order(s)`);
    }

    if (toDelete.has("reviews")) {
      const { error } = await service.from("reviews").delete().eq("user_id", id);
      if (error) return res.status(500).json({ error: `reviews: ${error.message}` });
      actions.push("Deleted reviews");
    }

    if (toDelete.has("inventory_log")) {
      const { error } = await service
        .from("inventory_log")
        .update({ created_by: null })
        .eq("created_by", id);
      if (error) return res.status(500).json({ error: `inventory_log: ${error.message}` });
      actions.push("Cleared inventory_log actor references");
    }

    if (body.clearProfileFields.length > 0 && !body.deleteAccount) {
      const patch: Record<string, null> = {};
      for (const field of body.clearProfileFields) patch[field] = null;
      const { error } = await service.from("profiles").update(patch).eq("id", id);
      if (error) return res.status(500).json({ error: `profile: ${error.message}` });
      actions.push(`Cleared profile fields: ${body.clearProfileFields.join(", ")}`);
    }

    if (body.deleteAccount) {
      const { error } = await service.auth.admin.deleteUser(id);
      if (error) {
        return res.status(500).json({
          error: `Auth delete failed: ${error.message}. Related rows may already be purged — retry or check FK blockers.`,
          actions,
        });
      }
      actions.push("Deleted auth user + profile (cascade)");
    }

    res.json({ ok: true, actions });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

export default router;
