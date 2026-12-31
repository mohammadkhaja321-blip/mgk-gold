-- MGK Gold Covering — editable public privacy policy and revision history.
CREATE TABLE IF NOT EXISTS public.privacy_policy_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  brand_name TEXT NOT NULL DEFAULT 'MGK Gold Covering',
  legal_business_name TEXT NOT NULL DEFAULT '',
  website_url TEXT NOT NULL DEFAULT '',
  registered_business_address TEXT NOT NULL DEFAULT '',
  support_email TEXT NOT NULL DEFAULT 'mgkgoldcovering.help@gmail.com',
  support_phone TEXT NOT NULL DEFAULT '8341529341',
  privacy_contact_email TEXT NOT NULL DEFAULT 'mgkgoldcovering.help@gmail.com',
  grievance_officer_name TEXT NOT NULL DEFAULT '',
  grievance_officer_designation TEXT NOT NULL DEFAULT '',
  grievance_contact_details TEXT NOT NULL DEFAULT '',
  effective_date DATE,
  last_updated DATE NOT NULL DEFAULT CURRENT_DATE,
  section_overrides JSONB NOT NULL DEFAULT '{}'::JSONB
    CHECK (jsonb_typeof(section_overrides) = 'object'),
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.privacy_policy_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id SMALLINT NOT NULL REFERENCES public.privacy_policy_settings(id) ON DELETE CASCADE,
  snapshot JSONB NOT NULL,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_privacy_policy_revisions_created
  ON public.privacy_policy_revisions (policy_id, created_at DESC);

ALTER TABLE public.privacy_policy_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.privacy_policy_revisions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.privacy_policy_settings FROM anon, authenticated;
REVOKE ALL ON public.privacy_policy_revisions FROM anon, authenticated;
GRANT ALL ON public.privacy_policy_settings TO service_role;
GRANT ALL ON public.privacy_policy_revisions TO service_role;

CREATE OR REPLACE FUNCTION public.record_privacy_policy_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.privacy_policy_revisions (policy_id, snapshot, changed_by)
    VALUES (NEW.id, to_jsonb(NEW), NEW.updated_by);
  ELSE
    INSERT INTO public.privacy_policy_revisions (policy_id, snapshot, changed_by)
    VALUES (OLD.id, to_jsonb(OLD), NEW.updated_by);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS privacy_policy_revision_on_write
  ON public.privacy_policy_settings;
CREATE TRIGGER privacy_policy_revision_on_write
  AFTER INSERT OR UPDATE ON public.privacy_policy_settings
  FOR EACH ROW EXECUTE FUNCTION public.record_privacy_policy_revision();

INSERT INTO public.privacy_policy_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;
