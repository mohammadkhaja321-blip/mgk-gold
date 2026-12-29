-- =====================================================================
-- MGK GOLD COVERING — Enterprise Coupons, Discounts & Campaigns System
-- Additive, idempotent, concurrency-safe PostgreSQL migration
-- Safe to re-run. Does NOT drop or modify existing data destructively.
-- =====================================================================

BEGIN;

-- 1. Optional profile fields for birthday & customer targeting
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS birth_date DATE,
  ADD COLUMN IF NOT EXISTS customer_group TEXT;

-- 2. Discount Campaigns
CREATE TABLE IF NOT EXISTS public.discount_campaigns (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'active', 'paused', 'completed', 'cancelled', 'archived')),
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  total_budget_paise BIGINT CHECK (total_budget_paise IS NULL OR total_budget_paise >= 0),
  spent_budget_paise BIGINT NOT NULL DEFAULT 0 CHECK (spent_budget_paise >= 0),
  reserved_budget_paise BIGINT NOT NULL DEFAULT 0 CHECK (reserved_budget_paise >= 0),
  total_redemption_limit INTEGER CHECK (total_redemption_limit IS NULL OR total_redemption_limit >= 0),
  current_redemption_count INTEGER NOT NULL DEFAULT 0 CHECK (current_redemption_count >= 0),
  reserved_redemption_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_redemption_count >= 0),
  target_segments JSONB NOT NULL DEFAULT '[]'::jsonb,
  mutually_exclusive BOOLEAN NOT NULL DEFAULT false,
  notifications_enabled BOOLEAN NOT NULL DEFAULT true,
  notification_template TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discount_campaigns_status ON public.discount_campaigns(status);

-- 3. Extend existing public.coupons table additively
ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS campaign_id UUID REFERENCES public.discount_campaigns(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS name TEXT,
  ADD COLUMN IF NOT EXISTS internal_campaign_name TEXT,
  ADD COLUMN IF NOT EXISTS admin_notes TEXT,
  ADD COLUMN IF NOT EXISTS banner_url TEXT,
  ADD COLUMN IF NOT EXISTS coupon_type TEXT NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS case_sensitive BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS calculation_base TEXT NOT NULL DEFAULT 'eligible_subtotal',
  ADD COLUMN IF NOT EXISTS max_discount_paise BIGINT,
  ADD COLUMN IF NOT EXISTS min_order_paise BIGINT,
  ADD COLUMN IF NOT EXISTS min_item_quantity INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS usage_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS per_customer_usage_limit INTEGER,
  ADD COLUMN IF NOT EXISTS reserved_usage_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_budget_paise BIGINT,
  ADD COLUMN IF NOT EXISTS spent_budget_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reserved_budget_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN IF NOT EXISTS eligibility_rules JSONB NOT NULL DEFAULT '{"operator":"AND","conditions":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS product_restrictions JSONB NOT NULL DEFAULT '{"mode":"all","include_ids":[],"exclude_ids":[],"exclude_discounted":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS category_restrictions JSONB NOT NULL DEFAULT '{"mode":"all","include_ids":[],"exclude_ids":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS collection_restrictions JSONB NOT NULL DEFAULT '{"include_ids":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS payment_method_restrictions JSONB NOT NULL DEFAULT '["razorpay","cod"]'::jsonb,
  ADD COLUMN IF NOT EXISTS stacking_rules JSONB NOT NULL DEFAULT '{"allow_with_payment_offer":false,"allow_multiple_coupons":false,"allow_with_shipping":true,"mutually_exclusive_campaign_ids":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS total_applied_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_failed_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS terms_text TEXT,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Widen discount_type check constraint to support all 5 coupon types safely
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.coupons'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%discount_type%'
  LOOP
    EXECUTE FORMAT('ALTER TABLE public.coupons DROP CONSTRAINT %I', v_conname);
  END LOOP;

  ALTER TABLE public.coupons
    ADD CONSTRAINT coupons_discount_type_check
    CHECK (discount_type IN ('percentage', 'fixed', 'free_shipping', 'product_discount', 'category_discount'));

  FOR v_conname IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.coupons'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%discount_value%'
  LOOP
    EXECUTE FORMAT('ALTER TABLE public.coupons DROP CONSTRAINT %I', v_conname);
  END LOOP;

  ALTER TABLE public.coupons
    ADD CONSTRAINT coupons_discount_value_nonneg
    CHECK (discount_value >= 0);

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'coupons_status_check'
  ) THEN
    ALTER TABLE public.coupons
      ADD CONSTRAINT coupons_status_check
      CHECK (status IN ('draft', 'scheduled', 'active', 'paused', 'expired', 'disabled', 'archived'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'coupons_type_check'
  ) THEN
    ALTER TABLE public.coupons
      ADD CONSTRAINT coupons_type_check
      CHECK (coupon_type IN ('public', 'private', 'customer_specific', 'auto_assigned'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'coupons_calc_base_check'
  ) THEN
    ALTER TABLE public.coupons
      ADD CONSTRAINT coupons_calc_base_check
      CHECK (calculation_base IN ('eligible_subtotal', 'cart_subtotal', 'shipping'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'coupons_reserved_usage_nonneg'
  ) THEN
    ALTER TABLE public.coupons
      ADD CONSTRAINT coupons_reserved_usage_nonneg CHECK (reserved_usage_count >= 0);
  END IF;
END $$;

-- Backfill name/status/paise and canonical usage/date columns from legacy columns if present
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'coupons' AND column_name = 'used_count'
  ) THEN
    EXECUTE 'UPDATE public.coupons SET usage_count = COALESCE(used_count, 0) WHERE usage_count = 0 AND COALESCE(used_count, 0) > 0';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'coupons' AND column_name = 'valid_from'
  ) THEN
    EXECUTE 'UPDATE public.coupons SET starts_at = COALESCE(starts_at, valid_from) WHERE starts_at IS NULL AND valid_from IS NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'coupons' AND column_name = 'valid_until'
  ) THEN
    EXECUTE 'UPDATE public.coupons SET expires_at = COALESCE(expires_at, valid_until) WHERE expires_at IS NULL AND valid_until IS NOT NULL';
  END IF;
END $$;

UPDATE public.coupons
SET name = COALESCE(NULLIF(name, ''), code),
    status = CASE WHEN is_active THEN COALESCE(NULLIF(status, ''), 'active') ELSE 'disabled' END,
    max_discount_paise = COALESCE(max_discount_paise, CASE WHEN max_discount_amount IS NOT NULL THEN ROUND(max_discount_amount * 100)::BIGINT ELSE NULL END),
    min_order_paise = COALESCE(min_order_paise, CASE WHEN min_order_amount IS NOT NULL THEN ROUND(min_order_amount * 100)::BIGINT ELSE NULL END)
WHERE name IS NULL OR name = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_coupons_code_upper
  ON public.coupons (UPPER(code));
CREATE INDEX IF NOT EXISTS idx_coupons_status_dates
  ON public.coupons (status, starts_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_coupons_campaign
  ON public.coupons (campaign_id);

-- 4. Orders: additive coupon & paise tracking columns
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS coupon_id UUID REFERENCES public.coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code TEXT,
  ADD COLUMN IF NOT EXISTS coupon_discount_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_offer_discount_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shipping_discount_paise BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_breakdown JSONB;

-- 5. Customer Segments
CREATE TABLE IF NOT EXISTS public.coupon_customer_segments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  rules JSONB NOT NULL DEFAULT '{"operator":"AND","conditions":[]}'::jsonb,
  is_dynamic BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.coupon_customer_segment_members (
  segment_id UUID NOT NULL REFERENCES public.coupon_customer_segments(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (segment_id, customer_id)
);

-- 6. Coupon Assignments (private / personalized / bulk)
CREATE TABLE IF NOT EXISTS public.coupon_assignments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_code TEXT NOT NULL,
  assigned_reason TEXT,
  campaign_id UUID REFERENCES public.discount_campaigns(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'reserved', 'redeemed', 'expired', 'revoked')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  redeemed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (coupon_id, assigned_code)
);

CREATE INDEX IF NOT EXISTS idx_coupon_assignments_customer ON public.coupon_assignments(customer_id, status);
CREATE INDEX IF NOT EXISTS idx_coupon_assignments_coupon ON public.coupon_assignments(coupon_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_assignments_code_upper ON public.coupon_assignments(UPPER(assigned_code));

-- 7. Coupon Reservations (concurrency-safe checkout hold)
CREATE TABLE IF NOT EXISTS public.coupon_reservations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  assignment_id UUID REFERENCES public.coupon_assignments(id) ON DELETE SET NULL,
  customer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  reservation_token TEXT NOT NULL UNIQUE,
  applied_code TEXT NOT NULL,
  discount_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount_paise >= 0),
  shipping_discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (shipping_discount_paise >= 0),
  status TEXT NOT NULL DEFAULT 'RESERVED'
    CHECK (status IN ('RESERVED', 'REDEEMED', 'RELEASED', 'EXPIRED')),
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  finalized_at TIMESTAMPTZ,
  release_reason TEXT,
  UNIQUE (order_id, coupon_id)
);

CREATE INDEX IF NOT EXISTS idx_coupon_reservations_active_exp
  ON public.coupon_reservations(expires_at)
  WHERE status = 'RESERVED' AND expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coupon_reservations_customer
  ON public.coupon_reservations(customer_id, coupon_id, status);

-- 8. Coupon Redemptions (finalized financial ledger)
CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  campaign_id UUID REFERENCES public.discount_campaigns(id) ON DELETE SET NULL,
  assignment_id UUID REFERENCES public.coupon_assignments(id) ON DELETE SET NULL,
  customer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  applied_code TEXT NOT NULL,
  gross_order_paise BIGINT NOT NULL DEFAULT 0,
  discount_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount_paise >= 0),
  shipping_discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (shipping_discount_paise >= 0),
  net_payable_paise BIGINT NOT NULL DEFAULT 0,
  payment_provider TEXT,
  status TEXT NOT NULL DEFAULT 'redeemed'
    CHECK (status IN ('redeemed', 'refunded', 'partially_refunded', 'cancelled')),
  refunded_amount_paise BIGINT NOT NULL DEFAULT 0,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, coupon_id)
);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon ON public.coupon_redemptions(coupon_id, redeemed_at DESC);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_customer ON public.coupon_redemptions(customer_id);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_campaign ON public.coupon_redemptions(campaign_id);

-- 9. Automated Reward Rules & Idempotent Event Log
CREATE TABLE IF NOT EXISTS public.coupon_automation_rules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  description TEXT,
  trigger_event TEXT NOT NULL
    CHECK (trigger_event IN (
      'new_customer',
      'order_completed',
      'spending_milestone',
      'inactive_customer',
      'birthday',
      'loyalty_milestone',
      'cart_threshold'
    )),
  coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  campaign_id UUID REFERENCES public.discount_campaigns(id) ON DELETE SET NULL,
  conditions JSONB NOT NULL DEFAULT '{"operator":"AND","conditions":[]}'::jsonb,
  assign_unique_code BOOLEAN NOT NULL DEFAULT true,
  code_prefix TEXT NOT NULL DEFAULT 'MGK',
  assignment_expiry_days INTEGER,
  notify_customer BOOLEAN NOT NULL DEFAULT true,
  notification_template TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  max_triggers_per_customer INTEGER NOT NULL DEFAULT 1,
  last_run_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.coupon_automation_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  rule_id UUID NOT NULL REFERENCES public.coupon_automation_rules(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  trigger_event TEXT NOT NULL,
  assignment_id UUID REFERENCES public.coupon_assignments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'processed' CHECK (status IN ('processed', 'skipped', 'failed')),
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (rule_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_coupon_automation_events_customer ON public.coupon_automation_events(customer_id);

-- 10. Promotion Notifications (idempotent customer alerts)
CREATE TABLE IF NOT EXISTS public.promotion_notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  coupon_id UUID REFERENCES public.coupons(id) ON DELETE SET NULL,
  assignment_id UUID REFERENCES public.coupon_assignments(id) ON DELETE SET NULL,
  channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email', 'sms')),
  template_key TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  is_read BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('pending', 'sent', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promotion_notifications_customer ON public.promotion_notifications(customer_id, created_at DESC);

-- 11. Admin Promotion Settings (singleton)
CREATE TABLE IF NOT EXISTS public.promotion_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id = true),
  auto_select_best_coupon BOOLEAN NOT NULL DEFAULT false,
  default_reservation_minutes INTEGER NOT NULL DEFAULT 10,
  allow_stacking_with_payment_offer BOOLEAN NOT NULL DEFAULT false,
  cod_redemption_policy TEXT NOT NULL DEFAULT 'reserve_until_delivered'
    CHECK (cod_redemption_policy IN ('reserve_until_delivered', 'confirm_on_order')),
  restore_coupon_on_cancel BOOLEAN NOT NULL DEFAULT true,
  restore_coupon_on_full_refund BOOLEAN NOT NULL DEFAULT false,
  brute_force_max_attempts_per_min INTEGER NOT NULL DEFAULT 15,
  default_timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.promotion_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- 12. Admin Audit Logs
CREATE TABLE IF NOT EXISTS public.promotion_audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promotion_audit_logs_created ON public.promotion_audit_logs(created_at DESC);

-- 13. RLS (customers only see their own assignments/notifications; admin uses service_role)
ALTER TABLE public.discount_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_customer_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_customer_segment_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_automation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'coupon_assignments' AND policyname = 'Customers view own coupon assignments'
  ) THEN
    CREATE POLICY "Customers view own coupon assignments"
      ON public.coupon_assignments FOR SELECT USING (auth.uid() = customer_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'coupon_redemptions' AND policyname = 'Customers view own coupon redemptions'
  ) THEN
    CREATE POLICY "Customers view own coupon redemptions"
      ON public.coupon_redemptions FOR SELECT USING (auth.uid() = customer_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'promotion_notifications' AND policyname = 'Customers view own promo notifications'
  ) THEN
    CREATE POLICY "Customers view own promo notifications"
      ON public.promotion_notifications FOR SELECT USING (auth.uid() = customer_id);
  END IF;
END $$;

-- =====================================================================
-- 14. ATOMIC CONCURRENCY-SAFE POSTGRESQL RPCs
-- =====================================================================

-- A. Reserve a coupon atomically during checkout (prevents over-redemption races)
CREATE OR REPLACE FUNCTION public.reserve_coupon_for_order(
  p_coupon_id UUID,
  p_customer_id UUID,
  p_order_id UUID,
  p_applied_code TEXT,
  p_discount_paise BIGINT,
  p_shipping_discount_paise BIGINT DEFAULT 0,
  p_assignment_id UUID DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_coupon_campaign_id UUID;
  v_coupon public.coupons%ROWTYPE;
  v_campaign public.discount_campaigns%ROWTYPE;
  v_has_campaign BOOLEAN := false;
  v_assignment public.coupon_assignments%ROWTYPE;
  v_existing public.coupon_reservations%ROWTYPE;
  v_customer_used INTEGER := 0;
  v_total_claim_paise BIGINT := GREATEST(0, p_discount_paise) + GREATEST(0, p_shipping_discount_paise);
  v_token TEXT;
  v_res_id UUID;
BEGIN
  -- Idempotency: same order + coupon already reserved or redeemed
  SELECT * INTO v_existing
  FROM public.coupon_reservations
  WHERE order_id = p_order_id AND coupon_id = p_coupon_id;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'reservation_id', v_existing.id,
      'status', v_existing.status
    );
  END IF;

  -- Lock coupon row first (consistent lock ordering: campaign -> coupon -> assignment)
  SELECT campaign_id INTO v_coupon_campaign_id FROM public.coupons WHERE id = p_coupon_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon not found';
  END IF;

  IF v_coupon_campaign_id IS NOT NULL THEN
    SELECT * INTO v_campaign
    FROM public.discount_campaigns
    WHERE id = v_coupon_campaign_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This promotional campaign is no longer available';
    END IF;
    v_has_campaign := true;
  END IF;

  SELECT * INTO v_coupon
  FROM public.coupons
  WHERE id = p_coupon_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon not found';
  END IF;

  IF v_coupon.campaign_id IS DISTINCT FROM v_coupon_campaign_id THEN
    IF v_coupon.campaign_id IS NOT NULL THEN
      SELECT * INTO v_campaign
      FROM public.discount_campaigns
      WHERE id = v_coupon.campaign_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This promotional campaign is no longer available';
      END IF;
      v_has_campaign := true;
    ELSE
      v_has_campaign := false;
    END IF;
  END IF;

  IF NOT v_coupon.is_active OR v_coupon.status NOT IN ('active', 'scheduled') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon is no longer active';
  END IF;
  IF v_coupon.starts_at IS NOT NULL AND v_coupon.starts_at > NOW() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon is not active yet';
  END IF;
  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= NOW() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon has expired';
  END IF;

  -- Check global usage limit atomically (redeemed + actively reserved)
  IF v_coupon.usage_limit IS NOT NULL AND
     (v_coupon.usage_count + v_coupon.reserved_usage_count) >= v_coupon.usage_limit THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon has reached its redemption limit';
  END IF;

  -- Check coupon budget
  IF v_coupon.max_budget_paise IS NOT NULL AND
     (v_coupon.spent_budget_paise + v_coupon.reserved_budget_paise + v_total_claim_paise) > v_coupon.max_budget_paise THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon budget has been exhausted';
  END IF;

  -- Check campaign limits & budget (guarded by v_has_campaign; never touches unassigned record)
  IF v_has_campaign THEN
    IF v_campaign.status <> 'active' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This promotional campaign is not active';
    END IF;
    IF v_campaign.starts_at IS NOT NULL AND v_campaign.starts_at > NOW() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This promotional campaign has not started yet';
    END IF;
    IF v_campaign.expires_at IS NOT NULL AND v_campaign.expires_at <= NOW() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This promotional campaign has ended';
    END IF;
    IF v_campaign.total_redemption_limit IS NOT NULL AND
       (v_campaign.current_redemption_count + v_campaign.reserved_redemption_count) >= v_campaign.total_redemption_limit THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This campaign redemption limit has been reached';
    END IF;
    IF v_campaign.total_budget_paise IS NOT NULL AND
       (v_campaign.spent_budget_paise + v_campaign.reserved_budget_paise + v_total_claim_paise) > v_campaign.total_budget_paise THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This campaign budget has been exhausted';
    END IF;
  END IF;

  -- Check per-customer limit (redeemed + active reservations)
  IF v_coupon.per_customer_usage_limit IS NOT NULL THEN
    SELECT
      COALESCE((SELECT COUNT(*) FROM public.coupon_redemptions WHERE coupon_id = p_coupon_id AND customer_id = p_customer_id AND status IN ('redeemed', 'partially_refunded')), 0)
      + COALESCE((SELECT COUNT(*) FROM public.coupon_reservations WHERE coupon_id = p_coupon_id AND customer_id = p_customer_id AND status = 'RESERVED'), 0)
    INTO v_customer_used;
    IF v_customer_used >= v_coupon.per_customer_usage_limit THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'You have already reached the usage limit for this coupon';
    END IF;
  END IF;

  -- Lock & verify customer assignment if provided or required
  IF p_assignment_id IS NOT NULL THEN
    SELECT * INTO v_assignment
    FROM public.coupon_assignments
    WHERE id = p_assignment_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon is not assigned to your account';
    END IF;
    IF v_assignment.customer_id <> p_customer_id OR v_assignment.coupon_id <> p_coupon_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon is not assigned to your account';
    END IF;
    IF v_assignment.status <> 'available' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This assigned coupon is no longer available';
    END IF;
    IF v_assignment.expires_at IS NOT NULL AND v_assignment.expires_at <= NOW() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This assigned coupon has expired';
    END IF;

    UPDATE public.coupon_assignments
    SET status = 'reserved'
    WHERE id = v_assignment.id;
  ELSIF v_coupon.coupon_type IN ('private', 'customer_specific', 'auto_assigned') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon is restricted to assigned customers';
  END IF;

  v_token := 'cpn_' || REPLACE(gen_random_uuid()::TEXT, '-', '');

  INSERT INTO public.coupon_reservations (
    coupon_id, assignment_id, customer_id, order_id, reservation_token,
    applied_code, discount_amount_paise, shipping_discount_paise, status, expires_at
  ) VALUES (
    p_coupon_id, p_assignment_id, p_customer_id, p_order_id, v_token,
    UPPER(p_applied_code), GREATEST(0, p_discount_paise), GREATEST(0, p_shipping_discount_paise),
    'RESERVED', p_expires_at
  ) RETURNING id INTO v_res_id;

  UPDATE public.coupons
  SET reserved_usage_count = reserved_usage_count + 1,
      reserved_budget_paise = reserved_budget_paise + v_total_claim_paise,
      total_applied_count = total_applied_count + 1,
      updated_at = NOW()
  WHERE id = p_coupon_id;

  IF v_has_campaign THEN
    UPDATE public.discount_campaigns
    SET reserved_redemption_count = reserved_redemption_count + 1,
        reserved_budget_paise = reserved_budget_paise + v_total_claim_paise,
        updated_at = NOW()
    WHERE id = v_campaign.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'reservation_id', v_res_id,
    'reservation_token', v_token,
    'status', 'RESERVED'
  );
END;
$$;

-- B. Confirm coupon redemption exactly once on payment confirmation (idempotent)
CREATE OR REPLACE FUNCTION public.confirm_coupon_redemption(
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res RECORD;
  v_order RECORD;
  v_claim BIGINT;
  v_campaign_id UUID;
  v_confirmed INTEGER := 0;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'order_not_found', 'confirmed', 0);
  END IF;

  FOR v_res IN
    SELECT * FROM public.coupon_reservations
    WHERE order_id = p_order_id
    ORDER BY coupon_id
    FOR UPDATE
  LOOP
    IF v_res.status = 'REDEEMED' THEN
      CONTINUE;
    END IF;

    v_claim := v_res.discount_amount_paise + v_res.shipping_discount_paise;

    -- Lock coupon + campaign
    UPDATE public.coupons
    SET usage_count = usage_count + 1,
        reserved_usage_count = CASE WHEN v_res.status = 'RESERVED' THEN GREATEST(0, reserved_usage_count - 1) ELSE reserved_usage_count END,
        spent_budget_paise = spent_budget_paise + v_claim,
        reserved_budget_paise = CASE WHEN v_res.status = 'RESERVED' THEN GREATEST(0, reserved_budget_paise - v_claim) ELSE reserved_budget_paise END,
        updated_at = NOW()
    WHERE id = v_res.coupon_id;

    SELECT campaign_id INTO v_campaign_id FROM public.coupons WHERE id = v_res.coupon_id;
    IF v_campaign_id IS NOT NULL THEN
      UPDATE public.discount_campaigns
      SET current_redemption_count = current_redemption_count + 1,
          reserved_redemption_count = CASE WHEN v_res.status = 'RESERVED' THEN GREATEST(0, reserved_redemption_count - 1) ELSE reserved_redemption_count END,
          spent_budget_paise = spent_budget_paise + v_claim,
          reserved_budget_paise = CASE WHEN v_res.status = 'RESERVED' THEN GREATEST(0, reserved_budget_paise - v_claim) ELSE reserved_budget_paise END,
          updated_at = NOW()
      WHERE id = v_campaign_id;
    END IF;

    IF v_res.assignment_id IS NOT NULL THEN
      UPDATE public.coupon_assignments
      SET status = 'redeemed', redeemed_at = NOW()
      WHERE id = v_res.assignment_id;
    END IF;

    UPDATE public.coupon_reservations
    SET status = 'REDEEMED', finalized_at = NOW()
    WHERE id = v_res.id;

    INSERT INTO public.coupon_redemptions (
      coupon_id, campaign_id, assignment_id, customer_id, order_id, applied_code,
      gross_order_paise, discount_amount_paise, shipping_discount_paise,
      net_payable_paise, payment_provider, status
    )
    SELECT
      v_res.coupon_id, c.campaign_id, v_res.assignment_id, v_res.customer_id, p_order_id, v_res.applied_code,
      ROUND((v_order.subtotal + v_order.shipping_fee) * 100)::BIGINT,
      v_res.discount_amount_paise, v_res.shipping_discount_paise,
      ROUND(v_order.total * 100)::BIGINT,
      v_order.payment_provider, 'redeemed'
    FROM public.coupons c WHERE c.id = v_res.coupon_id
    ON CONFLICT (order_id, coupon_id) DO NOTHING;

    v_confirmed := v_confirmed + 1;
  END LOOP;

  RETURN jsonb_build_object('outcome', CASE WHEN v_confirmed > 0 THEN 'confirmed' ELSE 'already_finalized' END, 'confirmed', v_confirmed);
END;
$$;

-- C. Release reserved coupon (payment failed / cancelled / expired) — idempotent
CREATE OR REPLACE FUNCTION public.release_coupon_reservation(
  p_order_id UUID,
  p_target_status TEXT DEFAULT 'RELEASED',
  p_reason TEXT DEFAULT 'released'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res RECORD;
  v_claim BIGINT;
  v_campaign_id UUID;
  v_released INTEGER := 0;
BEGIN
  IF p_target_status NOT IN ('RELEASED', 'EXPIRED') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid target status';
  END IF;

  FOR v_res IN
    SELECT * FROM public.coupon_reservations
    WHERE order_id = p_order_id AND status = 'RESERVED'
    ORDER BY coupon_id
    FOR UPDATE
  LOOP
    v_claim := v_res.discount_amount_paise + v_res.shipping_discount_paise;

    UPDATE public.coupons
    SET reserved_usage_count = GREATEST(0, reserved_usage_count - 1),
        reserved_budget_paise = GREATEST(0, reserved_budget_paise - v_claim),
        updated_at = NOW()
    WHERE id = v_res.coupon_id;

    SELECT campaign_id INTO v_campaign_id FROM public.coupons WHERE id = v_res.coupon_id;
    IF v_campaign_id IS NOT NULL THEN
      UPDATE public.discount_campaigns
      SET reserved_redemption_count = GREATEST(0, reserved_redemption_count - 1),
          reserved_budget_paise = GREATEST(0, reserved_budget_paise - v_claim),
          updated_at = NOW()
      WHERE id = v_campaign_id;
    END IF;

    IF v_res.assignment_id IS NOT NULL THEN
      UPDATE public.coupon_assignments
      SET status = CASE
        WHEN expires_at IS NOT NULL AND expires_at <= NOW() THEN 'expired'
        ELSE 'available'
      END
      WHERE id = v_res.assignment_id AND status = 'reserved';
    END IF;

    UPDATE public.coupon_reservations
    SET status = p_target_status,
        finalized_at = NOW(),
        release_reason = p_reason
    WHERE id = v_res.id;

    v_released := v_released + 1;
  END LOOP;

  RETURN jsonb_build_object('outcome', CASE WHEN v_released > 0 THEN 'released' ELSE 'none' END, 'released', v_released);
END;
$$;

-- D. Worker: Expire overdue coupon reservations (multi-worker safe)
CREATE OR REPLACE FUNCTION public.expire_coupon_reservations(p_limit INTEGER DEFAULT 100)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row RECORD;
  v_res JSONB;
  v_count INTEGER := 0;
BEGIN
  FOR v_row IN
    SELECT DISTINCT order_id
    FROM public.coupon_reservations
    WHERE status = 'RESERVED'
      AND expires_at IS NOT NULL
      AND expires_at <= NOW()
    LIMIT p_limit
  LOOP
    v_res := public.release_coupon_reservation(v_row.order_id, 'EXPIRED', 'coupon_reservation_expired');
    IF (v_res->>'released')::INTEGER > 0 THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;

  -- Also mark expired assignments
  UPDATE public.coupon_assignments
  SET status = 'expired'
  WHERE status = 'available'
    AND expires_at IS NOT NULL
    AND expires_at <= NOW();

  -- Auto-mark expired coupons
  UPDATE public.coupons
  SET status = 'expired', is_active = false, updated_at = NOW()
  WHERE status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at <= NOW();

  -- Auto-activate scheduled coupons whose start time has arrived
  UPDATE public.coupons
  SET status = 'active', is_active = true, updated_at = NOW()
  WHERE status = 'scheduled'
    AND starts_at IS NOT NULL
    AND starts_at <= NOW()
    AND (expires_at IS NULL OR expires_at > NOW());

  RETURN v_count;
END;
$$;

-- E. Restore/update redemption on cancellation or refund (idempotent)
CREATE OR REPLACE FUNCTION public.handle_coupon_order_reversal(
  p_order_id UUID,
  p_is_full_refund BOOLEAN DEFAULT false,
  p_refunded_paise BIGINT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_settings public.promotion_settings%ROWTYPE;
  v_restore_cancel BOOLEAN := true;
  v_restore_refund BOOLEAN := false;
  v_red public.coupon_redemptions%ROWTYPE;
  v_release JSONB;
BEGIN
  -- First release any active reservation
  v_release := public.release_coupon_reservation(p_order_id, 'RELEASED', 'order_cancelled');
  SELECT * INTO v_settings FROM public.promotion_settings WHERE id = true;
  IF FOUND THEN
    v_restore_cancel := COALESCE(v_settings.restore_coupon_on_cancel, true);
    v_restore_refund := COALESCE(v_settings.restore_coupon_on_full_refund, false);
  END IF;

  FOR v_red IN
    SELECT * FROM public.coupon_redemptions
    WHERE order_id = p_order_id AND status = 'redeemed'
    FOR UPDATE
  LOOP
    UPDATE public.coupon_redemptions
    SET status = CASE WHEN p_is_full_refund THEN 'refunded' ELSE 'cancelled' END,
        refunded_amount_paise = GREATEST(refunded_amount_paise, p_refunded_paise),
        updated_at = NOW()
    WHERE id = v_red.id;

    IF (p_is_full_refund AND v_restore_refund)
       OR (NOT p_is_full_refund AND v_restore_cancel) THEN
      UPDATE public.coupons
      SET usage_count = GREATEST(0, usage_count - 1),
          spent_budget_paise = GREATEST(0, spent_budget_paise - (v_red.discount_amount_paise + v_red.shipping_discount_paise)),
          updated_at = NOW()
      WHERE id = v_red.coupon_id;

      IF v_red.campaign_id IS NOT NULL THEN
        UPDATE public.discount_campaigns
        SET current_redemption_count = GREATEST(0, current_redemption_count - 1),
            spent_budget_paise = GREATEST(0, spent_budget_paise - (v_red.discount_amount_paise + v_red.shipping_discount_paise)),
            updated_at = NOW()
        WHERE id = v_red.campaign_id;
      END IF;

      IF v_red.assignment_id IS NOT NULL THEN
        UPDATE public.coupon_assignments
        SET status = CASE WHEN expires_at IS NOT NULL AND expires_at <= NOW() THEN 'expired' ELSE 'available' END,
            redeemed_at = NULL
        WHERE id = v_red.assignment_id AND status = 'redeemed';
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'released', COALESCE((v_release->>'released')::INTEGER, 0));
END;
$$;

-- Least-privilege grants
REVOKE ALL ON FUNCTION public.reserve_coupon_for_order(UUID, UUID, UUID, TEXT, BIGINT, BIGINT, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_coupon_redemption(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_coupon_reservation(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_coupon_reservations(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_coupon_order_reversal(UUID, BOOLEAN, BIGINT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_coupon_for_order(UUID, UUID, UUID, TEXT, BIGINT, BIGINT, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_coupon_redemption(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_coupon_reservation(UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_coupon_reservations(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.handle_coupon_order_reversal(UUID, BOOLEAN, BIGINT) TO service_role;

COMMIT;
