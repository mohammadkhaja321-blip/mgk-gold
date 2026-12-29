import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

const settingsSchema = z.object({
  enabled: z.boolean(),
  discount_type: z.enum(["percentage", "fixed"]),
  discount_value: z.number().min(0).max(100000),
  display_text: z.string().max(300),
}).superRefine((value, context) => {
  if (value.discount_type === "percentage" && value.discount_value > 100) {
    context.addIssue({ code: z.ZodIssueCode.too_big, maximum: 100, type: "number", inclusive: true, path: ["discount_value"], message: "Percentage cannot exceed 100" });
  }
});

router.get("/razorpay", requireAdmin, async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient()
      .from("payment_promotions")
      .select("*")
      .eq("provider", "razorpay")
      .maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data || { provider: "razorpay", enabled: false, discount_type: "percentage", discount_value: 0, display_text: "" });
  } catch (err) {
    next(err);
  }
});

router.patch("/razorpay", requireAdmin, async (req, res, next) => {
  try {
    const body = settingsSchema.parse(req.body);
    const { data, error } = await createServiceClient()
      .from("payment_promotions")
      .upsert({ provider: "razorpay", ...body }, { onConflict: "provider" })
      .select()
      .single();
    if (error) return res.status(400).json({ error: error.message });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

export default router;