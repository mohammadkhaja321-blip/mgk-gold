import { Router } from "express";
import { createServiceClient } from "../lib/supabase";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient()
      .from("privacy_policy_settings")
      .select(
        "brand_name, legal_business_name, website_url, registered_business_address, support_email, support_phone, privacy_contact_email, grievance_officer_name, grievance_officer_designation, grievance_contact_details, effective_date, last_updated, section_overrides, is_published"
      )
      .eq("id", 1)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(503).json({ error: "Privacy policy settings are not initialized." });
    res.set("Cache-Control", "no-store");
    if (!data.is_published) return res.json({ is_published: false });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

export default router;
