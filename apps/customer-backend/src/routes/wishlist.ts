import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { createUserClient } from "../lib/supabase";
import { enrichCartItemsStock } from "../lib/inventory";

const router = Router();

async function getOrCreateWishlist(
  supabase: ReturnType<typeof createUserClient>,
  userId: string
) {
  const { data: existing, error: existingError } = await supabase
    .from("wishlists")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (existingError) throw existingError;
  if (existing) return existing;

  const { data: created, error } = await supabase
    .from("wishlists")
    .insert({ user_id: userId })
    .select("id")
    .maybeSingle();

  if (!error && created) return created;
  if (error?.code !== "23505") throw error || new Error("Wishlist creation returned no result");

  const { data: createdByAnotherRequest, error: retryError } = await supabase
    .from("wishlists")
    .select("id")
    .eq("user_id", userId)
    .single();
  if (retryError) throw retryError;
  return createdByAnotherRequest;
}

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const wishlist = await getOrCreateWishlist(supabase, req.user!.id);

    const { data, error } = await supabase
      .from("wishlist_items")
      .select("*, product:products(*, category:categories(*))")
      .eq("wishlist_id", wishlist.id);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: enrichCartItemsStock(data || []) });
  } catch (err) {
    next(err);
  }
});

router.post("/toggle", requireAuth, async (req, res, next) => {
  try {
    const body = z.object({ productId: z.string().uuid() }).parse(req.body);
    const supabase = createUserClient(req.accessToken!);
    const { data: added, error } = await supabase.rpc("toggle_customer_wishlist", {
      p_product_id: body.productId,
    });

    if (error) {
      if (error.code === "P0001" || error.code === "22023") {
        return res.status(409).json({ error: error.message });
      }
      return res.status(500).json({ error: "Could not update your wishlist. Please try again." });
    }

    res.json({ added });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

export default router;
