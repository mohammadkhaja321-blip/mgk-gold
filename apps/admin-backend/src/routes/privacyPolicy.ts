import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();
router.use(requireAdmin);

const emailField = z.string().trim().email().max(254);
const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Enter a valid calendar date");
const websiteUrlField = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }, "Website URL must be a valid http:// or https:// URL");
const policySchema = z.object({
  brand_name: z.string().trim().min(1).max(120),
  legal_business_name: z.string().trim().max(200),
  website_url: websiteUrlField,
  registered_business_address: z.string().trim().max(1000),
  support_email: emailField,
  support_phone: z.string().trim().min(5).max(40),
  privacy_contact_email: emailField,
  grievance_officer_name: z.string().trim().max(200),
  grievance_officer_designation: z.string().trim().max(200),
  grievance_contact_details: z.string().trim().max(500),
  effective_date: dateField.or(z.literal("")),
  last_updated: dateField,
  section_overrides: z.record(z.string().max(80), z.string().max(5000)),
  is_published: z.boolean(),
});

router.get("/", async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient()
      .from("privacy_policy_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(503).json({ error: "Privacy policy settings are not initialized." });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get("/revisions", async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient()
      .from("privacy_policy_revisions")
      .select("id, snapshot, changed_by, created_at")
      .eq("policy_id", 1)
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

router.put("/", async (req, res, next) => {
  try {
    const body = policySchema.parse(req.body);
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("privacy_policy_settings")
      .upsert(
        {
          id: 1,
          ...body,
          effective_date: body.effective_date || null,
          updated_by: req.user!.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      )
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
