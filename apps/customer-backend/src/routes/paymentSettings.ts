import { Router } from "express";
import { createServiceClient } from "../lib/supabase";

const router = Router();

router.get("/razorpay", async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient()
      .from("payment_promotions")
      .select("enabled, discount_type, discount_value, display_text")
      .eq("provider", "razorpay")
      .maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data || { enabled: false, discount_type: "percentage", discount_value: 0, display_text: "" });
  } catch (err) {
    next(err);
  }
});

export default router;