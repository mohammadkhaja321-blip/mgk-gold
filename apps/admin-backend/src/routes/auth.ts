import { Router } from "express";
import { z } from "zod";
import { createAnonClient, createServiceClient } from "../lib/supabase";
import { requireAdmin } from "../middleware/auth";

const router = Router();

router.post("/login", async (req, res, next) => {
  try {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(1),
      })
      .parse(req.body);

    const supabase = createAnonClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: body.email,
      password: body.password,
    });

    if (error || !data.session) {
      return res.status(401).json({ error: error?.message || "Login failed" });
    }

    const service = createServiceClient();
    const { data: profile } = await service
      .from("profiles")
      .select("*")
      .eq("id", data.user.id)
      .maybeSingle();

    if (!profile || !["admin", "manager"].includes(profile.role)) {
      return res.status(403).json({ error: "Not an admin account" });
    }

    res.json({
      user: data.user,
      session: data.session,
      profile,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.get("/me", requireAdmin, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: profile, error } = await service
      .from("profiles")
      .select("*")
      .eq("id", req.user!.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    res.json({ user: req.user, profile });
  } catch (err) {
    next(err);
  }
});

export default router;
