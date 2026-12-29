-- ============================================
-- MGK GOLD COVERING — Supabase Database Schema
-- ============================================
-- Run this in your Supabase SQL Editor
-- This creates the complete ecommerce schema

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- PROFILES
-- ============================================
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT,
  phone TEXT,
  email TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin', 'manager')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Auto-create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.email
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================
-- CATEGORIES
-- ============================================
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  image_url TEXT,
  parent_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_categories_slug ON categories(slug);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_active ON categories(is_active);

-- ============================================
-- PRODUCTS
-- ============================================
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  subcategory_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  sku TEXT NOT NULL UNIQUE,
  description TEXT,
  short_description TEXT,
  price NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  original_price NUMERIC(10,2) CHECK (original_price >= 0),
  discount_percentage NUMERIC(5,2) CHECK (discount_percentage >= 0 AND discount_percentage <= 100),
  material TEXT,
  weight TEXT,
  dimensions TEXT,
  finish TEXT,
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  amazon_url TEXT,
  flipkart_url TEXT,
  rating NUMERIC(2,1) NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5),
  review_count INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  is_featured BOOLEAN NOT NULL DEFAULT false,
  is_bestseller BOOLEAN NOT NULL DEFAULT false,
  is_new_arrival BOOLEAN NOT NULL DEFAULT false,
  is_festival_special BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  cloudinary_image TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_subcategory ON products(subcategory_id);
CREATE INDEX IF NOT EXISTS idx_products_active ON products(is_active);
CREATE INDEX IF NOT EXISTS idx_products_featured ON products(is_featured) WHERE is_featured = true;
CREATE INDEX IF NOT EXISTS idx_products_bestseller ON products(is_bestseller) WHERE is_bestseller = true;
CREATE INDEX IF NOT EXISTS idx_products_new ON products(is_new_arrival) WHERE is_new_arrival = true;
CREATE INDEX IF NOT EXISTS idx_products_price ON products(price);
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_products_search ON products USING gin(
  to_tsvector(
    'simple',
    COALESCE(name, '') || ' ' || COALESCE(slug, '') || ' ' ||
    COALESCE(sku, '') || ' ' || COALESCE(description, '') || ' ' ||
    COALESCE(short_description, '') || ' ' || COALESCE(material, '') || ' ' ||
    COALESCE(finish, '')
  )
);
CREATE INDEX IF NOT EXISTS idx_products_search_trgm ON products USING gin(
  (COALESCE(name, '') || ' ' || COALESCE(slug, '') || ' ' ||
   COALESCE(sku, '') || ' ' || COALESCE(description, '') || ' ' ||
   COALESCE(short_description, '') || ' ' || COALESCE(material, '') || ' ' ||
   COALESCE(finish, '')) gin_trgm_ops
);

-- ============================================
-- PAYMENT PROMOTIONS
-- ============================================
CREATE TABLE IF NOT EXISTS payment_promotions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider TEXT NOT NULL UNIQUE CHECK (provider IN ('razorpay')),
  enabled BOOLEAN NOT NULL DEFAULT false,
  discount_type TEXT NOT NULL DEFAULT 'percentage' CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  display_text TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================
-- PRODUCT IMAGES
-- ============================================
CREATE TABLE IF NOT EXISTS product_images (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  image_url TEXT NOT NULL,
  alt_text TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id);

-- ============================================
-- PRODUCT VARIANTS
-- ============================================
CREATE TABLE IF NOT EXISTS product_variants (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  price_adjustment NUMERIC(10,2) DEFAULT 0,
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  sku_suffix TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_variants_product ON product_variants(product_id);

-- ============================================
-- ADDRESSES
-- ============================================
CREATE TABLE IF NOT EXISTS addresses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address_line_1 TEXT NOT NULL,
  address_line_2 TEXT,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  pincode TEXT NOT NULL CHECK (length(pincode) = 6),
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses(user_id);

-- ============================================
-- CARTS
-- ============================================
CREATE TABLE IF NOT EXISTS carts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_carts_user ON carts(user_id);

-- ============================================
-- CART ITEMS
-- ============================================
CREATE TABLE IF NOT EXISTS cart_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  cart_id UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(cart_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_cart_items_cart ON cart_items(cart_id);

-- ============================================
-- WISHLISTS
-- ============================================
CREATE TABLE IF NOT EXISTS wishlists (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wishlists_user ON wishlists(user_id);

-- ============================================
-- WISHLIST ITEMS
-- ============================================
CREATE TABLE IF NOT EXISTS wishlist_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  wishlist_id UUID NOT NULL REFERENCES wishlists(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(wishlist_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_wishlist_items_wishlist ON wishlist_items(wishlist_id);

-- ============================================
-- ORDERS
-- ============================================
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  order_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded')),
  payment_provider TEXT,
  payment_id TEXT,
  subtotal NUMERIC(10,2) NOT NULL CHECK (subtotal >= 0),
  discount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  shipping_fee NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (shipping_fee >= 0),
  tax NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (tax >= 0),
  total NUMERIC(10,2) NOT NULL CHECK (total >= 0),
  shipping_address JSONB,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_number ON orders(order_number);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_payment ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS partner_id UUID;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS partner_referral_id UUID;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS attribution_source TEXT;

-- ============================================
-- ORDER ITEMS
-- ============================================
CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name_snapshot TEXT NOT NULL,
  product_image_snapshot TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
  total_price NUMERIC(10,2) NOT NULL CHECK (total_price >= 0)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

-- ============================================
-- PARTNER PROGRAM
-- ============================================
CREATE TABLE IF NOT EXISTS partner_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  default_commission_rate NUMERIC(5,2) NOT NULL DEFAULT 10 CHECK (default_commission_rate >= 0 AND default_commission_rate <= 100),
  sales_commission_type TEXT NOT NULL DEFAULT 'percentage' CHECK (sales_commission_type IN ('percentage', 'fixed')),
  sales_fixed_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (sales_fixed_commission_amount >= 0),
  visit_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (visit_commission_amount >= 0),
  order_commission_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (order_commission_amount >= 0),
  minimum_withdrawal NUMERIC(10,2) NOT NULL DEFAULT 100 CHECK (minimum_withdrawal >= 0),
  attribution_window_days INTEGER NOT NULL DEFAULT 30 CHECK (attribution_window_days > 0),
  allow_self_purchase BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS partner_applications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  city TEXT,
  state TEXT,
  location_area TEXT,
  marketing_interest TEXT,
  interested_categories TEXT,
  promotion_channels TEXT[] NOT NULL DEFAULT '{}',
  social_profile_url TEXT,
  website_url TEXT,
  audience_reach TEXT,
  marketing_description TEXT,
  additional_comments TEXT,
  terms_accepted BOOLEAN NOT NULL DEFAULT false CHECK (terms_accepted),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended','deactivated')),
  admin_comment TEXT,
  reviewed_by UUID REFERENCES auth.users(id),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS partners (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  application_id UUID UNIQUE REFERENCES partner_applications(id) ON DELETE SET NULL,
  partner_code TEXT NOT NULL UNIQUE,
  referral_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','suspended','deactivated')),
  commission_rate NUMERIC(5,2) CHECK (commission_rate >= 0 AND commission_rate <= 100),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  suspended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS partner_referrals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  customer_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  referral_code TEXT NOT NULL,
  landing_page TEXT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  device_type TEXT,
  conversion_status TEXT NOT NULL DEFAULT 'visited' CHECK (conversion_status IN ('visited','account','converted')),
  UNIQUE(partner_id, session_id)
);

CREATE TABLE IF NOT EXISTS partner_attributions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  referral_id UUID REFERENCES partner_referrals(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  session_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'partner_link',
  attributed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_active_customer ON partner_attributions(customer_id) WHERE is_active AND customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_active_session ON partner_attributions(session_id) WHERE is_active;

CREATE TABLE IF NOT EXISTS partner_commissions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  attribution_id UUID REFERENCES partner_attributions(id) ON DELETE SET NULL,
  commission_rate NUMERIC(5,2) NOT NULL CHECK (commission_rate >= 0 AND commission_rate <= 100),
  eligible_amount NUMERIC(10,2) NOT NULL CHECK (eligible_amount >= 0),
  commission_amount NUMERIC(10,2) NOT NULL CHECK (commission_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','available','paid','reversed','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  available_at TIMESTAMPTZ,
  reversed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS partner_commission_ledger (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  commission_id UUID REFERENCES partner_commissions(id) ON DELETE RESTRICT,
  withdrawal_id UUID,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('visit_commission','order_commission','commission_available','withdrawal_reserved','withdrawal_cancelled','withdrawal_paid','commission_reversed','admin_adjustment')),
  amount NUMERIC(10,2) NOT NULL CHECK (amount <> 0),
  description TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE partner_commission_ledger ADD COLUMN IF NOT EXISTS source_key TEXT UNIQUE;

CREATE TABLE IF NOT EXISTS partner_withdrawals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  request_amount NUMERIC(10,2) NOT NULL CHECK (request_amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','processing','credited','rejected','cancelled')),
  admin_comment TEXT,
  transaction_reference TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  processed_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE partner_commission_ledger ADD CONSTRAINT partner_ledger_withdrawal_fk FOREIGN KEY (withdrawal_id) REFERENCES partner_withdrawals(id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS partner_payment_details (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL UNIQUE REFERENCES partners(id) ON DELETE CASCADE,
  account_holder_name TEXT NOT NULL,
  bank_account_number TEXT,
  ifsc TEXT,
  upi_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (bank_account_number IS NOT NULL OR upi_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS partner_notes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partners_referral ON partners(referral_code);
CREATE INDEX IF NOT EXISTS idx_partner_referrals_partner ON partner_referrals(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_attributions_customer ON partner_attributions(customer_id);
CREATE INDEX IF NOT EXISTS idx_partner_commissions_partner ON partner_commissions(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_withdrawals_status ON partner_withdrawals(status);
CREATE INDEX IF NOT EXISTS idx_orders_partner ON orders(partner_id);

CREATE OR REPLACE FUNCTION request_partner_withdrawal(p_amount NUMERIC)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_partner_id UUID;
  v_minimum NUMERIC;
  v_available NUMERIC;
  v_withdrawal_id UUID;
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
END;
$$;

CREATE OR REPLACE FUNCTION cancel_partner_withdrawal(p_withdrawal_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_withdrawal partner_withdrawals%ROWTYPE;
BEGIN
  SELECT w.* INTO v_withdrawal FROM partner_withdrawals w JOIN partners p ON p.id = w.partner_id
    WHERE w.id = p_withdrawal_id AND p.user_id = auth.uid() FOR UPDATE;
  IF v_withdrawal.id IS NULL OR v_withdrawal.status <> 'pending' THEN RAISE EXCEPTION 'only pending withdrawals can be cancelled'; END IF;
  UPDATE partner_withdrawals SET status = 'cancelled', updated_at = NOW() WHERE id = p_withdrawal_id;
  INSERT INTO partner_commission_ledger(partner_id, withdrawal_id, entry_type, amount, description, created_by)
    VALUES (v_withdrawal.partner_id, v_withdrawal.id, 'withdrawal_cancelled', v_withdrawal.request_amount, 'Withdrawal cancelled', auth.uid());
END;
$$;

CREATE OR REPLACE FUNCTION create_partner_commission_for_order(p_order_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_order orders%ROWTYPE; v_partner partners%ROWTYPE; v_attribution partner_attributions%ROWTYPE; v_settings partner_settings%ROWTYPE; v_rate NUMERIC; v_eligible NUMERIC; v_commission NUMERIC; v_id UUID;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.id IS NULL OR v_order.payment_status <> 'paid' OR v_order.partner_id IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM partner_commissions WHERE order_id = p_order_id) THEN
    SELECT id INTO v_id FROM partner_commissions WHERE order_id = p_order_id;
    RETURN v_id;
  END IF;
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
    VALUES (v_partner.id, v_order.id, v_attribution.id, v_rate, v_eligible, v_commission)
    RETURNING id INTO v_id;
  UPDATE partner_referrals SET conversion_status = 'converted', customer_id = v_order.user_id, last_activity_at = NOW() WHERE id = v_attribution.referral_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION sync_partner_commission_for_order(p_order_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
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
END;
$$;

REVOKE ALL ON FUNCTION create_partner_commission_for_order(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION sync_partner_commission_for_order(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_partner_commission_for_order(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION sync_partner_commission_for_order(UUID) TO service_role;

-- ============================================
-- REVIEWS
-- ============================================
CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  title TEXT,
  comment TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(product_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id);
CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(user_id);

-- ============================================
-- COUPONS
-- ============================================
CREATE TABLE IF NOT EXISTS coupons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code TEXT NOT NULL UNIQUE,
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(10,2) NOT NULL CHECK (discount_value > 0),
  min_order_amount NUMERIC(10,2),
  max_discount_amount NUMERIC(10,2),
  usage_limit INTEGER,
  usage_count INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupons_code ON coupons(code);

-- ============================================
-- COLLECTIONS
-- ============================================
CREATE TABLE IF NOT EXISTS collections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  image_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_collections_slug ON collections(slug);

-- ============================================
-- COLLECTION-PRODUCT JUNCTION
-- ============================================
CREATE TABLE IF NOT EXISTS collection_products (
  collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, product_id)
);

-- ============================================
-- INVENTORY LOG (for tracking changes)
-- ============================================
CREATE TABLE IF NOT EXISTS inventory_log (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  change_quantity INTEGER NOT NULL,
  reason TEXT NOT NULL,
  reference_id TEXT,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_log_product ON inventory_log(product_id);

-- ============================================
-- HELPER FUNCTIONS
-- ============================================

-- Generate order number
CREATE OR REPLACE FUNCTION generate_order_number()
RETURNS TEXT AS $$
BEGIN
  RETURN 'MGK-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');
END;
$$ LANGUAGE plpgsql;

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply updated_at triggers
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY['profiles', 'categories', 'products', 'addresses', 'carts', 'orders', 'collections'])
  LOOP
    EXECUTE format('
      DROP TRIGGER IF EXISTS update_%I_updated_at ON %I;
      CREATE TRIGGER update_%I_updated_at
        BEFORE UPDATE ON %I
        FOR EACH ROW EXECUTE FUNCTION update_updated_at();
    ', t, t, t, t);
  END LOOP;
END;
$$;
