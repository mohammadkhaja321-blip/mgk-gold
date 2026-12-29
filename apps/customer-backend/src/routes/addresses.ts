import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { createUserClient } from "../lib/supabase";

const router = Router();

const addressSchema = z.object({
  full_name: z.string().min(2).max(120),
  phone: z.string().min(10).max(15),
  address_line1: z.string().min(3).max(200),
  address_line2: z.string().max(200).optional().nullable(),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(80),
  pincode: z.string().length(6),
  is_default: z.boolean().optional(),
});

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const { data, error } = await supabase
      .from("addresses")
      .select("*")
      .eq("user_id", req.user!.id)
      .order("is_default", { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAuth, async (req, res, next) => {
  try {
    const body = addressSchema.parse(req.body);
    const supabase = createUserClient(req.accessToken!);

    if (body.is_default) {
      await supabase
        .from("addresses")
        .update({ is_default: false })
        .eq("user_id", req.user!.id);
    }

    const { data, error } = await supabase
      .from("addresses")
      .insert({ ...body, user_id: req.user!.id })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.patch("/:id", requireAuth, async (req, res, next) => {
  try {
    const body = addressSchema.partial().parse(req.body);
    const supabase = createUserClient(req.accessToken!);

    if (body.is_default) {
      await supabase
        .from("addresses")
        .update({ is_default: false })
        .eq("user_id", req.user!.id);
    }

    const { data, error } = await supabase
      .from("addresses")
      .update(body)
      .eq("id", req.params.id)
      .eq("user_id", req.user!.id)
      .select()
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Address not found" });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.delete("/:id", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const { error } = await supabase
      .from("addresses")
      .delete()
      .eq("id", req.params.id)
      .eq("user_id", req.user!.id);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
