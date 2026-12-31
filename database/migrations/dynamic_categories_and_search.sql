-- =====================================================================
-- MGK GOLD COVERING — Dynamic Categories, Product Aliases, Synonyms,
-- Search Outbox & Privacy-Conscious Search Analytics
-- =====================================================================
-- Migration: database/migrations/dynamic_categories_and_search.sql
-- Status: READY FOR REVIEW (additive, idempotent — run in Supabase SQL Editor)
--
-- Preserves all existing categories, collections, products, and URLs.
-- Rollback notes: All new columns are nullable or have safe defaults;
-- new tables can be dropped cleanly without affecting orders/inventory.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================
-- 1. ENHANCE CATEGORIES (DYNAMIC VISIBILITY, BANNERS, SEO, ARCHIVING)
-- ============================================
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS banner_url TEXT,
  ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS seo_title TEXT,
  ADD COLUMN IF NOT EXISTS seo_description TEXT,
  ADD COLUMN IF NOT EXISTS show_in_nav BOOLEAN NOT NULL DEFAULT true;

-- Prevent duplicate active category names (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_unique_active_name
  ON public.categories (LOWER(TRIM(name)))
  WHERE is_archived = false;

CREATE INDEX IF NOT EXISTS idx_categories_visibility
  ON public.categories (is_active, is_visible, is_archived, sort_order);

COMMENT ON COLUMN public.categories.is_visible IS
  'Manual admin visibility toggle. Effective customer visibility = is_active AND is_visible AND NOT is_archived AND has_visible_products. Never auto-overwritten when products are added.';

-- ============================================
-- 2. OPTIONAL PRODUCT SEARCH KEYWORDS & MERCHANDISING TAGS
-- ============================================
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS search_keywords TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_products_tags_gin ON public.products USING gin (tags);
CREATE INDEX IF NOT EXISTS idx_products_keywords_gin ON public.products USING gin (search_keywords);

-- ============================================
-- 3. PRODUCT ALIASES (MULTILINGUAL: EN, TE, HI, HINGLISH, TINGLISH)
-- ============================================
CREATE TABLE IF NOT EXISTS public.product_search_aliases (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'te', 'hi', 'hinglish', 'tinglish', 'other')),
  alias_type TEXT NOT NULL DEFAULT 'alternate_name' CHECK (alias_type IN ('alternate_name', 'spelling', 'regional', 'phrase', 'misspelling')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, normalized_alias)
);

CREATE INDEX IF NOT EXISTS idx_product_aliases_product ON public.product_search_aliases (product_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_product_aliases_normalized ON public.product_search_aliases (normalized_alias) WHERE is_active = true;
-- Supabase may install pg_trgm into either `public` or `extensions` schema.
DO $$
DECLARE
  v_schema TEXT;
BEGIN
  SELECT n.nspname INTO v_schema
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm'
  LIMIT 1;

  IF v_schema IS NOT NULL THEN
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_product_aliases_trgm ON public.product_search_aliases USING gin (normalized_alias %I.gin_trgm_ops)',
      v_schema
    );
  ELSE
    RAISE NOTICE 'pg_trgm extension not available; skipping trigram index (exact/normalized B-tree index remains active).';
  END IF;
END;
$$;

-- ============================================
-- 4. GLOBAL SEARCH SYNONYM GROUPS (ADMIN-MANAGED)
-- ============================================
CREATE TABLE IF NOT EXISTS public.search_synonyms (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  group_name TEXT NOT NULL UNIQUE,
  terms TEXT[] NOT NULL CHECK (array_length(terms, 1) >= 2),
  normalized_terms TEXT[] NOT NULL DEFAULT '{}',
  languages TEXT[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_synonyms_active ON public.search_synonyms (is_active) WHERE is_active = true;

-- Seed sensible starter jewellery synonym groups (safe ON CONFLICT DO NOTHING — editable/disableable in Admin)
INSERT INTO public.search_synonyms (group_name, terms, normalized_terms, languages, notes)
VALUES
  ('Jhumka Variants', ARRAY['jhumka','jhumki','jhumke','jumka','jumki','జుంకాలు','జుంకా','झुमका','झुमके'], ARRAY['jhumka','jhumki','jhumke','jumka','jumki','జుంకాలు','జుంకా','झुमका','झुमके'], ARRAY['en','te','hi','hinglish','tinglish'], 'Traditional bell earrings'),
  ('Bangles Variants', ARRAY['bangle','bangles','kangan','chudi','kada','gajulu','గాజులు','चूड़ी','कंगन'], ARRAY['bangle','bangles','kangan','chudi','kada','gajulu','గాజులు','चूड़ी','कंगन'], ARRAY['en','te','hi','hinglish','tinglish'], 'Wrist jewellery'),
  ('Necklace Variants', ARRAY['necklace','haar','haram','kasu','kasumalai','హారం','हार','नेकलेस'], ARRAY['necklace','haar','haram','kasu','kasumalai','హారం','हार','नेकलेस'], ARRAY['en','te','hi','hinglish','tinglish'], 'Neck jewellery'),
  ('Earrings Variants', ARRAY['earring','earrings','ear tops','ear studs','jhumka','kammalu','కమ్మలు','झुमके','इयररिंग'], ARRAY['earring','earrings','ear tops','ear studs','jhumka','kammalu','కమ్మలు','झुमके','इयररिंग'], ARRAY['en','te','hi','hinglish','tinglish'], 'Ear jewellery'),
  ('Waist Belt Variants', ARRAY['vaddanam','oddiyanam','waist belt','kamarbandh','వడ్డాణం','कमरबंद'], ARRAY['vaddanam','oddiyanam','waist belt','kamarbandh','వడ్డాణం','कमरबंद'], ARRAY['en','te','hi','hinglish','tinglish'], 'Bridal waist belt'),
  ('Bridal & Wedding', ARRAY['bridal','wedding','pelli','shaadi','dulhan','పెళ్లి','शादी'], ARRAY['bridal','wedding','pelli','shaadi','dulhan','పెళ్లి','शादी'], ARRAY['en','te','hi','hinglish','tinglish'], 'Wedding occasion intent')
ON CONFLICT (group_name) DO NOTHING;

-- ============================================
-- 5. ASYNCHRONOUS SEARCH INDEX SYNC OUTBOX
-- ============================================
CREATE TABLE IF NOT EXISTS public.search_index_jobs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('product', 'category', 'synonym', 'full_reindex')),
  entity_id UUID,
  action TEXT NOT NULL CHECK (action IN ('upsert', 'delete', 'reindex_all')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  dedupe_key TEXT,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_search_jobs_pending_dedupe
  ON public.search_index_jobs (dedupe_key)
  WHERE status IN ('pending', 'processing') AND dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_search_jobs_queue
  ON public.search_index_jobs (status, next_retry_at ASC);

-- ============================================
-- 6. SEARCH SETTINGS (SINGLETON)
-- ============================================
CREATE TABLE IF NOT EXISTS public.search_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  suggestions_enabled BOOLEAN NOT NULL DEFAULT true,
  max_suggestions INTEGER NOT NULL DEFAULT 8 CHECK (max_suggestions BETWEEN 3 AND 20),
  min_query_length INTEGER NOT NULL DEFAULT 2 CHECK (min_query_length BETWEEN 1 AND 5),
  typo_tolerance_enabled BOOLEAN NOT NULL DEFAULT true,
  analytics_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.search_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ============================================
-- 7. PRIVACY-CONSCIOUS SEARCH ANALYTICS (NO PII)
-- ============================================
CREATE TABLE IF NOT EXISTS public.search_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  query TEXT NOT NULL,
  normalized_query TEXT NOT NULL,
  result_count INTEGER NOT NULL DEFAULT 0,
  clicked_product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  is_zero_result BOOLEAN NOT NULL DEFAULT false,
  source TEXT NOT NULL DEFAULT 'shop' CHECK (source IN ('shop', 'autocomplete', 'voice', 'category')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_events_normalized ON public.search_events (normalized_query, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_search_events_zero ON public.search_events (is_zero_result, created_at DESC) WHERE is_zero_result = true;

-- ============================================
-- 8. COMPLEMENTARY CATEGORIES (FOR RECOMMENDATIONS)
-- ============================================
CREATE TABLE IF NOT EXISTS public.category_complements (
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  complementary_category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  weight INTEGER NOT NULL DEFAULT 10,
  PRIMARY KEY (category_id, complementary_category_id),
  CHECK (category_id <> complementary_category_id)
);

-- updated_at triggers
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'product_search_aliases',
    'search_synonyms',
    'search_index_jobs'
  ])
  LOOP
    EXECUTE format('
      DROP TRIGGER IF EXISTS update_%I_updated_at ON public.%I;
      CREATE TRIGGER update_%I_updated_at
        BEFORE UPDATE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
    ', t, t, t, t);
  END LOOP;
END;
$$;

-- Strict RLS on internal search tables (service_role manages writes; public reads handled via backend API)
ALTER TABLE public.product_search_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_synonyms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_index_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_complements ENABLE ROW LEVEL SECURITY;
