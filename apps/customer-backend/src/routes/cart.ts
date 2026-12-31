import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { createUserClient } from "../lib/supabase";
import { enrichCartItemsStock } from "../lib/inventory";

const router = Router();

async function getOrCreateCart(supabase: ReturnType<typeof createUserClient>, userId: string) {
  const { data: existing, error: existingError } = await supabase
    .from("carts")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (existingError) throw existingError;
  if (existing) return existing;

  const { data: created, error } = await supabase
    .from("carts")
    .insert({ user_id: userId })
    .select("id")
    .maybeSingle();

  if (!error && created) return created;
  if (error?.code !== "23505") throw error || new Error("Cart creation returned no result");

  const { data: createdByAnotherRequest, error: retryError } = await supabase
    .from("carts")
    .select("id")
    .eq("user_id", userId)
    .single();
  if (retryError) throw retryError;
  return createdByAnotherRequest;
}

async function getCartCount(supabase: ReturnType<typeof createUserClient>, cartId: string): Promise<number> {
  const { data } = await supabase
    .from("cart_items")
    .select("quantity")
    .eq("cart_id", cartId);
  return (data || []).reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
}

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const cart = await getOrCreateCart(supabase, req.user!.id);

    const { data, error } = await supabase
      .from("cart_items")
      .select("*, product:products(*, category:categories(*))")
      .eq("cart_id", cart.id)
      .order("created_at", { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    const items = enrichCartItemsStock(data || []);
    const cartCount = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
    res.json({ data: items, cartId: cart.id, cartCount });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/cart/items — increment cart quantity atomically (used when cache is cold).
 * Returns the real cart_item row id, final quantity, and authoritative total cartCount.
 */
router.post("/items", requireAuth, async (req, res, next) => {
  try {
    const body = z
      .object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1).max(99).default(1),
      })
      .parse(req.body);

    const supabase = createUserClient(req.accessToken!);
    const { data: quantity, error } = await supabase.rpc("add_customer_cart_item", {
      p_product_id: body.productId,
      p_quantity: body.quantity,
    });

    if (error) {
      console.error("[cart] add_customer_cart_item RPC failed", {
        code: error.code,
        message: error.message,
      });
      if (error.code === "PGRST202" || error.code === "42883") {
        return res.status(503).json({
          error: "Cart updates are temporarily unavailable. Please contact support.",
        });
      }
      if (error.code === "P0001" || error.code === "22023") {
        return res.status(409).json({ error: error.message });
      }
      return res.status(500).json({ error: "Could not update your cart. Please try again." });
    }

    const cart = await getOrCreateCart(supabase, req.user!.id);
    const { data: row } = await supabase
      .from("cart_items")
      .select("id, product_id, quantity")
      .eq("cart_id", cart.id)
      .eq("product_id", body.productId)
      .maybeSingle();
    const cartCount = await getCartCount(supabase, cart.id);

    res.status(201).json({
      ok: true,
      quantity: Number(row?.quantity ?? quantity),
      item: row || null,
      cartCount,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

/**
 * PUT /api/cart/items/product/:productId — IDEMPOTENT absolute quantity setter.
 * Strictly SETS the exact target quantity (0 = remove).
 * Mathematically impossible for retries/races to multiply or double-add items!
 */
router.put("/items/product/:productId", requireAuth, async (req, res, next) => {
  try {
    const productId = z.string().uuid().parse(req.params.productId);
    const body = z
      .object({ quantity: z.number().int().min(0).max(99) })
      .parse(req.body);

    const supabase = createUserClient(req.accessToken!);
    const cart = await getOrCreateCart(supabase, req.user!.id);

    const { data: existing } = await supabase
      .from("cart_items")
      .select("id, quantity")
      .eq("cart_id", cart.id)
      .eq("product_id", productId)
      .maybeSingle();

    if (body.quantity === 0) {
      if (existing) {
        await supabase.from("cart_items").delete().eq("id", existing.id);
      }
      const cartCount = await getCartCount(supabase, cart.id);
      return res.json({ ok: true, quantity: 0, item: null, cartCount });
    }

    if (existing) {
      // Reuse existing atomic stock-validated RPC
      const { error } = await supabase.rpc("set_customer_cart_item_quantity", {
        p_item_id: existing.id,
        p_quantity: body.quantity,
      });
      if (error) {
        if (error.code === "P0001" || error.code === "22023") {
          return res.status(409).json({ error: error.message });
        }
        return res.status(500).json({ error: "Could not update your cart. Please try again." });
      }
      const cartCount = await getCartCount(supabase, cart.id);
      return res.json({
        ok: true,
        quantity: body.quantity,
        item: { id: existing.id, product_id: productId, quantity: body.quantity },
        cartCount,
      });
    }

    // Item not in cart yet — insert via stock-validated RPC, then clamp to exact target if a concurrent insert raced
    const { data: addedQty, error: addErr } = await supabase.rpc("add_customer_cart_item", {
      p_product_id: productId,
      p_quantity: body.quantity,
    });
    if (addErr) {
      if (addErr.code === "P0001" || addErr.code === "22023") {
        return res.status(409).json({ error: addErr.message });
      }
      return res.status(500).json({ error: "Could not update your cart. Please try again." });
    }

    const { data: created } = await supabase
      .from("cart_items")
      .select("id, product_id, quantity")
      .eq("cart_id", cart.id)
      .eq("product_id", productId)
      .maybeSingle();

    if (created && Number(created.quantity) !== body.quantity) {
      await supabase.rpc("set_customer_cart_item_quantity", {
        p_item_id: created.id,
        p_quantity: body.quantity,
      });
    }

    const finalQty = created ? body.quantity : Number(addedQty ?? body.quantity);
    const cartCount = await getCartCount(supabase, cart.id);
    return res.json({
      ok: true,
      quantity: finalQty,
      item: created ? { id: created.id, product_id: productId, quantity: finalQty } : null,
      cartCount,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.patch("/items/:itemId", requireAuth, async (req, res, next) => {
  try {
    const body = z
      .object({ quantity: z.number().int().min(0).max(99) })
      .parse(req.body);

    const supabase = createUserClient(req.accessToken!);
    const { error } = await supabase.rpc("set_customer_cart_item_quantity", {
      p_item_id: req.params.itemId,
      p_quantity: body.quantity,
    });

    if (error) {
      if (error.code === "P0001" || error.code === "22023") {
        return res.status(409).json({ error: error.message });
      }
      return res.status(500).json({ error: "Could not update your cart. Please try again." });
    }

    const cart = await getOrCreateCart(supabase, req.user!.id);
    const cartCount = await getCartCount(supabase, cart.id);
    res.json({ ok: true, quantity: body.quantity, cartCount });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.delete("/items/:itemId", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const { error } = await supabase
      .from("cart_items")
      .delete()
      .eq("id", req.params.itemId);
    if (error) return res.status(500).json({ error: error.message });
    const cart = await getOrCreateCart(supabase, req.user!.id);
    const cartCount = await getCartCount(supabase, cart.id);
    res.json({ ok: true, cartCount });
  } catch (err) {
    next(err);
  }
});

export default router;
