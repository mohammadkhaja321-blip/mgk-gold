-- ============================================
-- MGK — APPLY ON EXISTING SUPABASE PROJECT
-- Project already has core tables (categories, products,
-- subcategories, inventory, addresses with address_line1, etc.)
-- This script:
--   1) adds missing columns / tables our apps need
--   2) enables RLS + policies
--   3) seeds demo catalog + collections
-- Safe to re-run (IF NOT EXISTS / ON CONFLICT).
-- ============================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ---------- Align columns ----------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS email text;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS cloudinary_image text;

-- App uses inventory_log for audit (separate from public.inventory stock rows)
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS amazon_url TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS flipkart_url TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS partner_id UUID;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS partner_referral_id UUID;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS attribution_source TEXT;

CREATE TABLE IF NOT EXISTS public.payment_promotions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider text NOT NULL UNIQUE CHECK (provider IN ('razorpay')),
  enabled boolean NOT NULL DEFAULT false,
  discount_type text NOT NULL DEFAULT 'percentage' CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  display_text text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.partner_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  default_commission_rate NUMERIC(5,2) NOT NULL DEFAULT 10 CHECK (default_commission_rate >= 0 AND default_commission_rate <= 100),
  visit_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (visit_commission_amount >= 0),
  order_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (order_commission_amount >= 0),
  minimum_withdrawal NUMERIC(10,2) NOT NULL DEFAULT 100 CHECK (minimum_withdrawal >= 0),
  attribution_window_days INTEGER NOT NULL DEFAULT 30 CHECK (attribution_window_days > 0),
  allow_self_purchase BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.partner_settings ADD COLUMN IF NOT EXISTS visit_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (visit_commission_amount >= 0);
ALTER TABLE public.partner_settings ADD COLUMN IF NOT EXISTS order_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (order_commission_amount >= 0);
ALTER TABLE public.partner_settings ADD COLUMN IF NOT EXISTS sales_commission_type TEXT NOT NULL DEFAULT 'percentage' CHECK (sales_commission_type IN ('percentage', 'fixed'));
ALTER TABLE public.partner_settings ADD COLUMN IF NOT EXISTS sales_fixed_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (sales_fixed_commission_amount >= 0);
ALTER TABLE public.partner_settings DROP COLUMN IF EXISTS holding_period_days;

CREATE TABLE IF NOT EXISTS public.partner_applications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, city TEXT, state TEXT, location_area TEXT,
  marketing_interest TEXT, interested_categories TEXT, promotion_channels TEXT[] NOT NULL DEFAULT '{}',
  social_profile_url TEXT, website_url TEXT, audience_reach TEXT, marketing_description TEXT, additional_comments TEXT,
  terms_accepted BOOLEAN NOT NULL DEFAULT false CHECK (terms_accepted),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended','deactivated')),
  admin_comment TEXT, reviewed_by UUID REFERENCES auth.users(id), submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.partners (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  application_id UUID UNIQUE REFERENCES partner_applications(id) ON DELETE SET NULL,
  partner_code TEXT NOT NULL UNIQUE, referral_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','suspended','deactivated')),
  commission_rate NUMERIC(5,2) CHECK (commission_rate >= 0 AND commission_rate <= 100),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), suspended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.partner_referrals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL, customer_id UUID REFERENCES auth.users(id) ON DELETE SET NULL, referral_code TEXT NOT NULL,
  landing_page TEXT NOT NULL, first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL, device_type TEXT, conversion_status TEXT NOT NULL DEFAULT 'visited' CHECK (conversion_status IN ('visited','account','converted')),
  UNIQUE(partner_id, session_id)
);

CREATE TABLE IF NOT EXISTS public.partner_attributions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  referral_id UUID REFERENCES partner_referrals(id) ON DELETE SET NULL, customer_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  session_id TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'partner_link', attributed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_active_customer ON public.partner_attributions(customer_id) WHERE is_active AND customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_active_session ON public.partner_attributions(session_id) WHERE is_active;

CREATE TABLE IF NOT EXISTS public.partner_commissions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT, attribution_id UUID REFERENCES partner_attributions(id) ON DELETE SET NULL,
  commission_rate NUMERIC(5,2) NOT NULL CHECK (commission_rate >= 0 AND commission_rate <= 100), eligible_amount NUMERIC(10,2) NOT NULL CHECK (eligible_amount >= 0),
  commission_amount NUMERIC(10,2) NOT NULL CHECK (commission_amount >= 0), status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','available','paid','reversed','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), approved_at TIMESTAMPTZ, available_at TIMESTAMPTZ, reversed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.partner_withdrawals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  request_amount NUMERIC(10,2) NOT NULL CHECK (request_amount > 0), status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','processing','credited','rejected','cancelled')),
  admin_comment TEXT, transaction_reference TEXT, requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), processed_at TIMESTAMPTZ, processed_by UUID REFERENCES auth.users(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.partner_commission_ledger (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT, commission_id UUID REFERENCES partner_commissions(id) ON DELETE RESTRICT,
  withdrawal_id UUID REFERENCES partner_withdrawals(id) ON DELETE RESTRICT, entry_type TEXT NOT NULL CHECK (entry_type IN ('visit_commission','order_commission','commission_available','withdrawal_reserved','withdrawal_cancelled','withdrawal_paid','commission_reversed','admin_adjustment')),
  amount NUMERIC(10,2) NOT NULL CHECK (amount <> 0), description TEXT NOT NULL, created_by UUID REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.partner_commission_ledger ADD COLUMN IF NOT EXISTS source_key TEXT;
DROP INDEX IF EXISTS public.idx_partner_ledger_source;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'partner_commission_ledger_source_key_key') THEN
    ALTER TABLE public.partner_commission_ledger ADD CONSTRAINT partner_commission_ledger_source_key_key UNIQUE (source_key);
  END IF;
END $$;
ALTER TABLE public.partner_settings DROP COLUMN IF EXISTS holding_period_days;
ALTER TABLE public.partner_commission_ledger DROP CONSTRAINT IF EXISTS partner_commission_ledger_entry_type_check;
ALTER TABLE public.partner_commission_ledger ADD CONSTRAINT partner_commission_ledger_entry_type_check CHECK (entry_type IN ('visit_commission','order_commission','commission_available','withdrawal_reserved','withdrawal_cancelled','withdrawal_paid','commission_reversed','admin_adjustment'));

CREATE TABLE IF NOT EXISTS public.partner_payment_details (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), partner_id UUID NOT NULL UNIQUE REFERENCES partners(id) ON DELETE CASCADE, account_holder_name TEXT NOT NULL,
  bank_account_number TEXT, ifsc TEXT, upi_id TEXT, verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), CHECK (bank_account_number IS NOT NULL OR upi_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.partner_notes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE, note TEXT NOT NULL, created_by UUID REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partners_referral ON public.partners(referral_code);
CREATE INDEX IF NOT EXISTS idx_partner_referrals_partner ON public.partner_referrals(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_attributions_customer ON public.partner_attributions(customer_id);
CREATE INDEX IF NOT EXISTS idx_partner_commissions_partner ON public.partner_commissions(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_withdrawals_status ON public.partner_withdrawals(status);
CREATE INDEX IF NOT EXISTS idx_orders_partner ON public.orders(partner_id);

INSERT INTO public.partner_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.request_partner_withdrawal(p_amount NUMERIC)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_partner_id UUID; v_minimum NUMERIC; v_available NUMERIC; v_withdrawal_id UUID;
BEGIN
  SELECT id INTO v_partner_id FROM partners WHERE user_id = auth.uid() AND status = 'approved' FOR UPDATE;
  IF v_partner_id IS NULL THEN RAISE EXCEPTION 'approved partner account required'; END IF;
  SELECT minimum_withdrawal INTO v_minimum FROM partner_settings WHERE id = true;
  v_minimum := COALESCE(v_minimum, 100);
  SELECT COALESCE(SUM(amount), 0) INTO v_available FROM partner_commission_ledger WHERE partner_id = v_partner_id;
  IF p_amount < v_minimum THEN RAISE EXCEPTION 'minimum withdrawal is %', v_minimum; END IF;
  IF p_amount > v_available THEN RAISE EXCEPTION 'withdrawal exceeds available commission'; END IF;
  INSERT INTO partner_withdrawals(partner_id, request_amount) VALUES (v_partner_id, p_amount) RETURNING id INTO v_withdrawal_id;
  INSERT INTO partner_commission_ledger(partner_id, withdrawal_id, entry_type, amount, description, created_by)
    VALUES (v_partner_id, v_withdrawal_id, 'withdrawal_reserved', -p_amount, 'Withdrawal reservation', auth.uid());
  RETURN v_withdrawal_id;
END; $$;

CREATE OR REPLACE FUNCTION public.cancel_partner_withdrawal(p_withdrawal_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_withdrawal partner_withdrawals%ROWTYPE;
BEGIN
  SELECT w.* INTO v_withdrawal FROM partner_withdrawals w JOIN partners p ON p.id = w.partner_id WHERE w.id = p_withdrawal_id AND p.user_id = auth.uid() FOR UPDATE;
  IF v_withdrawal.id IS NULL OR v_withdrawal.status <> 'pending' THEN RAISE EXCEPTION 'only pending withdrawals can be cancelled'; END IF;
  UPDATE partner_withdrawals SET status = 'cancelled', updated_at = NOW() WHERE id = p_withdrawal_id;
  INSERT INTO partner_commission_ledger(partner_id, withdrawal_id, entry_type, amount, description, created_by)
    VALUES (v_withdrawal.partner_id, v_withdrawal.id, 'withdrawal_cancelled', v_withdrawal.request_amount, 'Withdrawal cancelled', auth.uid());
END; $$;

CREATE OR REPLACE FUNCTION public.create_partner_commission_for_order(p_order_id UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order orders%ROWTYPE; v_partner partners%ROWTYPE; v_attribution partner_attributions%ROWTYPE; v_settings partner_settings%ROWTYPE; v_rate NUMERIC; v_eligible NUMERIC; v_commission NUMERIC; v_id UUID;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.id IS NULL OR v_order.payment_status <> 'paid' OR v_order.partner_id IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM partner_commissions WHERE order_id = p_order_id) THEN SELECT id INTO v_id FROM partner_commissions WHERE order_id = p_order_id; RETURN v_id; END IF;
  SELECT * INTO v_partner FROM partners WHERE id = v_order.partner_id AND status = 'approved';
  IF v_partner.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_attribution FROM partner_attributions WHERE id = v_order.partner_referral_id AND is_active AND expires_at > NOW();
  IF v_attribution.id IS NULL THEN RETURN NULL; END IF;
  IF v_order.user_id = v_partner.user_id AND NOT COALESCE((SELECT allow_self_purchase FROM partner_settings WHERE id = true), false) THEN RETURN NULL; END IF;
  SELECT * INTO v_settings FROM partner_settings WHERE id = true;
  v_rate := COALESCE(v_partner.commission_rate, v_settings.default_commission_rate, 10);
  v_eligible := GREATEST(0, v_order.subtotal - v_order.discount);
  v_commission := CASE WHEN v_settings.sales_commission_type = 'fixed' THEN v_settings.sales_fixed_commission_amount ELSE v_eligible * v_rate / 100 END;
  INSERT INTO partner_commissions(partner_id, order_id, attribution_id, commission_rate, eligible_amount, commission_amount)
    VALUES (v_partner.id, v_order.id, v_attribution.id, v_rate, v_eligible, v_commission) RETURNING id INTO v_id;
  UPDATE partner_referrals SET conversion_status = 'converted', customer_id = v_order.user_id, last_activity_at = NOW() WHERE id = v_attribution.referral_id;
  RETURN v_id;
END; $$;

CREATE OR REPLACE FUNCTION public.sync_partner_commission_for_order(p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_order orders%ROWTYPE; v_commission partner_commissions%ROWTYPE; v_holding INTEGER;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id;
  SELECT * INTO v_commission FROM partner_commissions WHERE order_id = p_order_id FOR UPDATE;
  IF v_commission.id IS NULL THEN RETURN; END IF;
  IF v_order.status IN ('cancelled', 'returned') AND v_commission.status NOT IN ('reversed', 'cancelled') THEN
    UPDATE partner_commissions SET status = 'reversed', reversed_at = NOW() WHERE id = v_commission.id;
    IF v_commission.status IN ('available', 'paid') THEN
      INSERT INTO partner_commission_ledger(partner_id, commission_id, entry_type, amount, description)
        VALUES (v_commission.partner_id, v_commission.id, 'commission_reversed', -v_commission.commission_amount, 'Commission reversed for cancelled or returned order');
    END IF;
    RETURN;
  END IF;
  IF v_order.status = 'delivered' AND v_order.payment_status = 'paid' AND v_commission.status = 'pending' THEN
    UPDATE partner_commissions SET status = 'available', approved_at = NOW(), available_at = NOW() WHERE id = v_commission.id;
    INSERT INTO partner_commission_ledger(partner_id, commission_id, entry_type, amount, description)
      VALUES (v_commission.partner_id, v_commission.id, 'commission_available', v_commission.commission_amount, 'Commission available after holding period');
  END IF;
END; $$;

REVOKE ALL ON FUNCTION public.create_partner_commission_for_order(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_partner_commission_for_order(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_partner_commission_for_order(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.sync_partner_commission_for_order(uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.inventory_log (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  change_quantity integer NOT NULL,
  reason text NOT NULL,
  reference_id text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventory_log_product ON public.inventory_log(product_id);

-- Allow upsert by (collection_id, product_id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'collection_products_collection_id_product_id_key'
  ) THEN
    ALTER TABLE public.collection_products
      ADD CONSTRAINT collection_products_collection_id_product_id_key
      UNIQUE (collection_id, product_id);
  END IF;
END $$;

-- Profile auto-create on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.email
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','categories','products','addresses','carts','orders','collections','subcategories']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS update_%I_updated_at ON public.%I', t, t);
    EXECUTE format(
      'CREATE TRIGGER update_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.update_updated_at()',
      t, t
    );
  END LOOP;
END $$;

-- ---------- RLS ----------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcategories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wishlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wishlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_commission_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_payment_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_notes ENABLE ROW LEVEL SECURITY;

-- Drop known policies then recreate (idempotent)
DO $$
DECLARE pol record;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- profiles
CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT USING (auth.uid() = id);
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE
  USING (auth.uid() = id) WITH CHECK (auth.uid() = id AND role = 'customer');
CREATE POLICY "Admins can view all profiles" ON public.profiles FOR SELECT USING (is_admin());
CREATE POLICY "Admins can update any profile" ON public.profiles FOR UPDATE USING (is_admin());

-- categories / subcategories / products / images / variants
CREATE POLICY "Anyone can view active categories" ON public.categories FOR SELECT USING (is_active = true);
CREATE POLICY "Admins can view all categories" ON public.categories FOR SELECT USING (is_admin());
CREATE POLICY "Admins can insert categories" ON public.categories FOR INSERT WITH CHECK (is_admin());
CREATE POLICY "Admins can update categories" ON public.categories FOR UPDATE USING (is_admin());
CREATE POLICY "Admins can delete categories" ON public.categories FOR DELETE USING (is_admin());

CREATE POLICY "Anyone can view active subcategories" ON public.subcategories FOR SELECT USING (is_active = true);
CREATE POLICY "Admins manage subcategories" ON public.subcategories FOR ALL USING (is_admin());

CREATE POLICY "Anyone can view active products" ON public.products FOR SELECT USING (is_active = true);
CREATE POLICY "Admins can view all products" ON public.products FOR SELECT USING (is_admin());
CREATE POLICY "Admins can insert products" ON public.products FOR INSERT WITH CHECK (is_admin());
CREATE POLICY "Admins can update products" ON public.products FOR UPDATE USING (is_admin());
CREATE POLICY "Admins can delete products" ON public.products FOR DELETE USING (is_admin());

CREATE POLICY "Anyone can view product images" ON public.product_images FOR SELECT USING (true);
CREATE POLICY "Admins manage product images" ON public.product_images FOR ALL USING (is_admin());

CREATE POLICY "Anyone can view active variants" ON public.product_variants FOR SELECT USING (is_active = true);
CREATE POLICY "Admins manage variants" ON public.product_variants FOR ALL USING (is_admin());

CREATE POLICY "Admins manage inventory" ON public.inventory FOR ALL USING (is_admin());
CREATE POLICY "Admins view inventory log" ON public.inventory_log FOR SELECT USING (is_admin());
CREATE POLICY "Admins insert inventory log" ON public.inventory_log FOR INSERT WITH CHECK (is_admin());

CREATE POLICY "Admins manage partner settings" ON public.partner_settings FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Customers view own partner application" ON public.partner_applications FOR SELECT USING (auth.uid() = user_id OR is_admin());
CREATE POLICY "Customers submit own partner application" ON public.partner_applications FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Admins manage partner applications" ON public.partner_applications FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Partners view own profile" ON public.partners FOR SELECT USING (auth.uid() = user_id OR is_admin());
CREATE POLICY "Admins manage partners" ON public.partners FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Partners view own referrals" ON public.partner_referrals FOR SELECT USING (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own attributions" ON public.partner_attributions FOR SELECT USING (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own commissions" ON public.partner_commissions FOR SELECT USING (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own ledger" ON public.partner_commission_ledger FOR SELECT USING (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own withdrawals" ON public.partner_withdrawals FOR SELECT USING (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Admins manage withdrawals" ON public.partner_withdrawals FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Partners view own payment details" ON public.partner_payment_details FOR SELECT USING (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND p.user_id = auth.uid()) OR is_admin());
CREATE POLICY "Partners manage own payment details" ON public.partner_payment_details FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND p.user_id = auth.uid()));
CREATE POLICY "Partners update own payment details" ON public.partner_payment_details FOR UPDATE USING (EXISTS (SELECT 1 FROM public.partners p WHERE p.id = partner_id AND p.user_id = auth.uid()));
CREATE POLICY "Admins view partner notes" ON public.partner_notes FOR SELECT USING (is_admin());
CREATE POLICY "Admins manage partner notes" ON public.partner_notes FOR ALL USING (is_admin()) WITH CHECK (is_admin());

-- addresses
CREATE POLICY "Users can view own addresses" ON public.addresses FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own addresses" ON public.addresses FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own addresses" ON public.addresses FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can delete own addresses" ON public.addresses FOR DELETE USING (auth.uid() = user_id);
CREATE POLICY "Admins can view all addresses" ON public.addresses FOR SELECT USING (is_admin());

-- carts
CREATE POLICY "Users can view own cart" ON public.carts FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can create own cart" ON public.carts FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own cart" ON public.carts FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can view own cart items" ON public.cart_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid()));
CREATE POLICY "Users can insert own cart items" ON public.cart_items FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid()));
CREATE POLICY "Users can update own cart items" ON public.cart_items FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid()));
CREATE POLICY "Users can delete own cart items" ON public.cart_items FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid()));

-- wishlists
CREATE POLICY "Users can view own wishlist" ON public.wishlists FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can create own wishlist" ON public.wishlists FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can view own wishlist items" ON public.wishlist_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.wishlists w WHERE w.id = wishlist_id AND w.user_id = auth.uid()));
CREATE POLICY "Users can insert own wishlist items" ON public.wishlist_items FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.wishlists w WHERE w.id = wishlist_id AND w.user_id = auth.uid()));
CREATE POLICY "Users can delete own wishlist items" ON public.wishlist_items FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.wishlists w WHERE w.id = wishlist_id AND w.user_id = auth.uid()));

-- orders
CREATE POLICY "Users can view own orders" ON public.orders FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can create own orders" ON public.orders FOR INSERT WITH CHECK (auth.uid() = user_id AND partner_id IS NULL AND partner_referral_id IS NULL);
CREATE POLICY "Admins can view all orders" ON public.orders FOR SELECT USING (is_admin());
CREATE POLICY "Admins can update orders" ON public.orders FOR UPDATE USING (is_admin());

CREATE POLICY "Users can view own order items" ON public.order_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.user_id = auth.uid()));
CREATE POLICY "Users can insert own order items" ON public.order_items FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.user_id = auth.uid()));
CREATE POLICY "Admins can view all order items" ON public.order_items FOR SELECT USING (is_admin());

-- reviews / coupons / collections
CREATE POLICY "Anyone can view approved reviews" ON public.reviews FOR SELECT USING (is_approved = true OR auth.uid() = user_id OR is_admin());
CREATE POLICY "Users can create reviews" ON public.reviews FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own reviews" ON public.reviews FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Admins manage reviews" ON public.reviews FOR ALL USING (is_admin());

CREATE POLICY "Anyone can view active coupons" ON public.coupons FOR SELECT
  USING (is_active = true AND (valid_until IS NULL OR valid_until > now()));
CREATE POLICY "Admins manage coupons" ON public.coupons FOR ALL USING (is_admin());

CREATE POLICY "Anyone can view active collections" ON public.collections FOR SELECT USING (is_active = true);
CREATE POLICY "Admins manage collections" ON public.collections FOR ALL USING (is_admin());
CREATE POLICY "Anyone can view collection products" ON public.collection_products FOR SELECT USING (true);
CREATE POLICY "Admins manage collection products" ON public.collection_products FOR ALL USING (is_admin());

-- Allow service role full access is implicit; grant anon/authenticated usage via policies above.

-- ---------- SEED ----------
INSERT INTO public.categories (name, slug, description, image_url, sort_order, is_active)
VALUES
  ('Bangles', 'bangles', 'Elegant gold covering bangles', 'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80', 1, true),
  ('Necklaces', 'necklaces', 'Stunning necklace collections', 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80', 2, true),
  ('Earrings', 'earrings', 'Beautiful earring designs', 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=600&q=80', 3, true),
  ('Rings', 'rings', 'Exquisite ring collection', 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=600&q=80', 4, true),
  ('Temple jewellery', 'temple-jewellery', 'Traditional temple designs', 'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?w=600&q=80', 5, true),
  ('Chains', 'chains', 'Gold covering chains', 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80', 6, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  image_url = EXCLUDED.image_url,
  sort_order = EXCLUDED.sort_order,
  is_active = true;

INSERT INTO public.products (
  category_id, name, slug, sku, description, short_description,
  price, original_price, discount_percentage, material, weight, dimensions, finish,
  stock_quantity, low_stock_threshold, rating, review_count,
  is_featured, is_bestseller, is_new_arrival, is_festival_special, is_active, cloudinary_image
)
SELECT
  c.id,
  v.name, v.slug, v.sku, v.description, v.short_description,
  v.price, v.original_price, v.discount_percentage, v.material, v.weight, v.dimensions, v.finish,
  v.stock_quantity, v.low_stock_threshold, v.rating, v.review_count,
  v.is_featured, v.is_bestseller, v.is_new_arrival, v.is_festival_special, true, v.image
FROM (
  VALUES
    ('bangles', 'Royal Antique Gold Bangle Set', 'royal-antique-gold-bangle-set', 'MGK001',
     'Exquisite antique finish gold covering bangle set', 'Set of 4 bangles',
     1299::numeric, 1999::numeric, 35::numeric, 'Gold Covering', '45g', '2.6 inches', 'Antique Matte',
     25, 5, 4.5::numeric, 128, true, true, false, false,
     'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80'),
    ('necklaces', 'Lakshmi Temple Necklace Set', 'lakshmi-temple-necklace-set', 'MGK002',
     'Traditional temple necklace with Lakshmi pendant', 'Necklace + Earrings',
     2499::numeric, 3499::numeric, 29::numeric, 'Gold Covering', '85g', '18 inches', 'High Polish',
     15, 3, 4.8::numeric, 96, true, false, true, true,
     'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80'),
    ('earrings', 'Diamond Cut Jhumka Earrings', 'diamond-cut-jhumka-earrings', 'MGK003',
     'Stunning diamond cut jhumka style earrings', 'Pair of earrings',
     899::numeric, 1299::numeric, 31::numeric, 'Gold Covering', '18g', '3cm drop', 'Diamond Cut',
     40, 10, 4.6::numeric, 203, true, true, false, false,
     'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=600&q=80'),
    ('rings', 'Stone Studded Cocktail Ring', 'stone-studded-cocktail-ring', 'MGK004',
     'Elegant stone studded cocktail ring', 'Adjustable ring',
     599::numeric, 899::numeric, 33::numeric, 'Gold Covering', '8g', 'Adjustable', 'Rose Gold',
     55, 10, 4.3::numeric, 78, true, false, true, false,
     'https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=600&q=80'),
    ('temple-jewellery', 'Bridal Temple Hair Brooch', 'bridal-temple-hair-brooch', 'MGK005',
     'Traditional bridal temple hair accessory', 'Hair brooch',
     1799::numeric, 2499::numeric, 28::numeric, 'Gold Covering', '35g', '5 inches', 'Temple Gold',
     10, 3, 4.9::numeric, 45, false, true, false, true,
     'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?w=600&q=80'),
    ('chains', 'Italian Design Gold Chain', 'italian-design-gold-chain', 'MGK006',
     'Sleek Italian design gold covering chain', '22 inch chain',
     1099::numeric, 1599::numeric, 31::numeric, 'Gold Covering', '28g', '22 inches', 'High Polish',
     30, 5, 4.4::numeric, 156, false, false, true, false,
     'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80'),
    ('necklaces', 'Peacock Design Choker Set', 'peacock-design-choker-set', 'MGK007',
     'Beautiful peacock design choker necklace set', 'Choker + Earrings',
     1899::numeric, 2799::numeric, 32::numeric, 'Gold Covering', '65g', '14 inches', 'Antique Gold',
     18, 5, 4.7::numeric, 89, true, true, false, false,
     'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80'),
    ('bangles', 'Kada Bangle Gold Covering', 'kada-bangle-gold-covering', 'MGK008',
     'Heavy kada style gold covering bangle', 'Single bangle',
     799::numeric, 1199::numeric, 33::numeric, 'Gold Covering', '32g', '2.8 inches', 'Matte Gold',
     45, 10, 4.2::numeric, 67, false, false, true, false,
     'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80')
) AS v(
  category_slug, name, slug, sku, description, short_description,
  price, original_price, discount_percentage, material, weight, dimensions, finish,
  stock_quantity, low_stock_threshold, rating, review_count,
  is_featured, is_bestseller, is_new_arrival, is_festival_special, image
)
JOIN public.categories c ON c.slug = v.category_slug
ON CONFLICT (sku) DO UPDATE SET
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  stock_quantity = EXCLUDED.stock_quantity,
  is_active = true,
  cloudinary_image = EXCLUDED.cloudinary_image,
  is_featured = EXCLUDED.is_featured,
  is_bestseller = EXCLUDED.is_bestseller,
  is_new_arrival = EXCLUDED.is_new_arrival,
  is_festival_special = EXCLUDED.is_festival_special;

-- Primary product images
INSERT INTO public.product_images (product_id, image_url, alt_text, sort_order, is_primary)
SELECT p.id, p.cloudinary_image, p.name, 0, true
FROM public.products p
WHERE p.sku LIKE 'MGK%'
  AND p.cloudinary_image IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.product_images pi WHERE pi.product_id = p.id AND pi.is_primary = true
  );

INSERT INTO public.collections (name, slug, description, image_url, sort_order, is_active)
VALUES
  ('Bridal Essentials', 'bridal-essentials', 'Temple sets, harams, and statement pieces for the big day',
   'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?w=800&q=80', 1, true),
  ('Everyday Gold', 'everyday-gold', 'Lightweight chains, studs, and daily-wear elegance',
   'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=800&q=80', 2, true),
  ('Festival Specials', 'festival-specials', 'Bright festive looks for every celebration',
   'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=800&q=80', 3, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  image_url = EXCLUDED.image_url,
  is_active = true;

INSERT INTO public.collection_products (collection_id, product_id, sort_order)
SELECT col.id, p.id, v.sort_order
FROM (VALUES
  ('bridal-essentials', 'MGK002', 1),
  ('bridal-essentials', 'MGK005', 2),
  ('bridal-essentials', 'MGK007', 3),
  ('everyday-gold', 'MGK006', 1),
  ('everyday-gold', 'MGK004', 2),
  ('everyday-gold', 'MGK008', 3),
  ('festival-specials', 'MGK001', 1),
  ('festival-specials', 'MGK003', 2),
  ('festival-specials', 'MGK002', 3)
) AS v(collection_slug, sku, sort_order)
JOIN public.collections col ON col.slug = v.collection_slug
JOIN public.products p ON p.sku = v.sku
ON CONFLICT (collection_id, product_id) DO UPDATE SET sort_order = EXCLUDED.sort_order;

-- Done. Promote an admin after creating Auth user:
-- UPDATE public.profiles SET role = 'admin' WHERE email = 'your-admin@email.com';
