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

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const cart = await getOrCreateCart(supabase, req.user!.id);

    const { data, error } = await supabase
      .from("cart_items")
      .select("*, product:products(*, category:categories(*))")
      .eq("cart_id", cart.id);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: enrichCartItemsStock(data || []), cartId: cart.id });
  } catch (err) {
    next(err);
  }
});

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

    res.status(201).json({ ok: true, quantity });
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

    res.json({ ok: true });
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
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
