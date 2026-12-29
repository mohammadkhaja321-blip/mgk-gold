import { Router } from "express";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

router.get("/", requireAdmin, async (_req, res, next) => {
  try {
    const supabase = createServiceClient();

    const [
      productsRes,
      ordersRes,
      lowStockRes,
      pendingOrdersRes,
      recentOrdersRes,
      activeResvRes,
    ] = await Promise.all([
      supabase.from("products").select("id", { count: "exact", head: true }),
      supabase.from("orders").select("id, total, payment_status", { count: "exact" }),
      supabase
        .from("products")
        .select("id, name, sku, stock_quantity, reserved_stock, low_stock_threshold")
        .eq("is_active", true)
        .order("stock_quantity", { ascending: true })
        .limit(100),
      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .in("status", ["pending", "confirmed"]),
      supabase
        .from("orders")
        .select("id, order_number, status, payment_status, total, created_at")
        .order("created_at", { ascending: false })
        .limit(8),
      supabase
        .from("inventory_reservations")
        .select("id", { count: "exact", head: true })
        .eq("status", "ACTIVE"),
    ]);

    const lowStockRows = lowStockRes.error
      ? (
          await supabase
            .from("products")
            .select("id, name, sku, stock_quantity, low_stock_threshold")
            .eq("is_active", true)
            .order("stock_quantity", { ascending: true })
            .limit(100)
        ).data || []
      : lowStockRes.data || [];

    const paidOrders = (ordersRes.data || []).filter(
      (o) => o.payment_status === "paid"
    );
    const revenue = paidOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);

    const lowStock = lowStockRows
      .map((p) => {
        const reserved = Number((p as { reserved_stock?: number }).reserved_stock ?? 0);
        const available = Math.max(0, p.stock_quantity - reserved);
        return { ...p, reserved_stock: reserved, available_stock: available };
      })
      .filter((p) => p.available_stock <= (p.low_stock_threshold ?? 5));

    const outOfStockCount = lowStock.filter((p) => p.available_stock <= 0).length;

    res.json({
      stats: {
        totalProducts: productsRes.count || 0,
        totalOrders: ordersRes.count || 0,
        pendingOrders: pendingOrdersRes.count || 0,
        revenue,
        lowStockCount: lowStock.length,
        outOfStockCount,
        activeReservationsCount: activeResvRes.error ? 0 : activeResvRes.count || 0,
      },
      lowStock,
      recentOrders: recentOrdersRes.data || [],
    });
  } catch (err) {
    next(err);
  }
});

export default router;
