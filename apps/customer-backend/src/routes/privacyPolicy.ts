import { Router } from "express";
import { createServiceClient } from "../lib/supabase";

const router = Router();

function isMissingTableError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "42703" ||
    /does not exist|schema cache|could not find/i.test(error.message || "")
  );
}

router.get("/", async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient()
      .from("privacy_policy_settings")
      .select(
        "brand_name, legal_business_name, website_url, registered_business_address, support_email, support_phone, privacy_contact_email, grievance_officer_name, grievance_officer_designation, grievance_contact_details, effective_date, last_updated, section_overrides, is_published"
      )
      .eq("id", 1)
      .maybeSingle();

    res.set("Cache-Control", "no-store");
    if (error) {
      if (isMissingTableError(error)) {
        return res.json({ is_published: true, fallback: true });
      }
      return res.status(500).json({ error: error.message });
    }
    if (!data) {
      return res.json({ is_published: true, fallback: true });
    }
    if (!data.is_published) return res.json({ is_published: false });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

export default router;
