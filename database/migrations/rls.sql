-- ============================================
-- MGK GOLD COVERING — Row Level Security (RLS)
-- ============================================
-- Run this AFTER schema.sql in your Supabase SQL Editor
-- This is CRITICAL for security

-- Enable RLS on all tables
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE wishlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE wishlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_commission_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_payment_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_notes ENABLE ROW LEVEL SECURITY;

-- ============================================
-- HELPER: Check if user is admin
-- ============================================
CREATE OR REPLACE FUNCTION is_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid()
    AND role IN ('admin', 'manager')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- PROFILES
-- ============================================
-- Users can read their own profile
CREATE POLICY "Users can view own profile"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

-- Users can update their own profile
CREATE POLICY "Users can update own profile"
  ON profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id AND role = 'customer');

-- Admins can view all profiles
CREATE POLICY "Admins can view all profiles"
  ON profiles FOR SELECT
  USING (is_admin());

-- Admins can update any profile
CREATE POLICY "Admins can update any profile"
  ON profiles FOR UPDATE
  USING (is_admin());

-- ============================================
-- CATEGORIES (Public read, Admin write)
-- ============================================
CREATE POLICY "Anyone can view active categories"
  ON categories FOR SELECT
  USING (is_active = true);

CREATE POLICY "Admins can view all categories"
  ON categories FOR SELECT
  USING (is_admin());

CREATE POLICY "Admins can insert categories"
  ON categories FOR INSERT
  WITH CHECK (is_admin());

CREATE POLICY "Admins can update categories"
  ON categories FOR UPDATE
  USING (is_admin());

CREATE POLICY "Admins can delete categories"
  ON categories FOR DELETE
  USING (is_admin());

-- ============================================
-- PRODUCTS (Public read, Admin write)
-- ============================================
CREATE POLICY "Anyone can view active products"
  ON products FOR SELECT
  USING (is_active = true);

CREATE POLICY "Admins can view all products"
  ON products FOR SELECT
  USING (is_admin());

CREATE POLICY "Admins can insert products"
  ON products FOR INSERT
  WITH CHECK (is_admin());

CREATE POLICY "Admins can update products"
  ON products FOR UPDATE
  USING (is_admin());

CREATE POLICY "Admins can delete products"
  ON products FOR DELETE
  USING (is_admin());

-- ============================================
-- PRODUCT IMAGES (Public read, Admin write)
-- ============================================
CREATE POLICY "Anyone can view product images"
  ON product_images FOR SELECT
  USING (true);

CREATE POLICY "Admins can manage product images"
  ON product_images FOR ALL
  USING (is_admin());

-- ============================================
-- PRODUCT VARIANTS (Public read, Admin write)
-- ============================================
CREATE POLICY "Anyone can view active variants"
  ON product_variants FOR SELECT
  USING (is_active = true);

CREATE POLICY "Admins can manage variants"
  ON product_variants FOR ALL
  USING (is_admin());

-- ============================================
-- ADDRESSES (User owns their addresses)
-- ============================================
CREATE POLICY "Users can view own addresses"
  ON addresses FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own addresses"
  ON addresses FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own addresses"
  ON addresses FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own addresses"
  ON addresses FOR DELETE
  USING (auth.uid() = user_id);

CREATE POLICY "Admins can view all addresses"
  ON addresses FOR SELECT
  USING (is_admin());

-- ============================================
-- CARTS (User owns their cart)
-- ============================================
CREATE POLICY "Users can view own cart"
  ON carts FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can create own cart"
  ON carts FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own cart"
  ON carts FOR UPDATE
  USING (auth.uid() = user_id);

-- ============================================
-- CART ITEMS (User owns their cart items)
-- ============================================
CREATE POLICY "Users can view own cart items"
  ON cart_items FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM carts WHERE carts.id = cart_items.cart_id AND carts.user_id = auth.uid()
  ));

CREATE POLICY "Users can insert own cart items"
  ON cart_items FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM carts WHERE carts.id = cart_items.cart_id AND carts.user_id = auth.uid()
  ));

CREATE POLICY "Users can update own cart items"
  ON cart_items FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM carts WHERE carts.id = cart_items.cart_id AND carts.user_id = auth.uid()
  ));

CREATE POLICY "Users can delete own cart items"
  ON cart_items FOR DELETE
  USING (EXISTS (
    SELECT 1 FROM carts WHERE carts.id = cart_items.cart_id AND carts.user_id = auth.uid()
  ));

-- ============================================
-- WISHLISTS (User owns their wishlist)
-- ============================================
CREATE POLICY "Users can view own wishlist"
  ON wishlists FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can create own wishlist"
  ON wishlists FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- ============================================
-- WISHLIST ITEMS
-- ============================================
CREATE POLICY "Users can view own wishlist items"
  ON wishlist_items FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM wishlists WHERE wishlists.id = wishlist_items.wishlist_id AND wishlists.user_id = auth.uid()
  ));

CREATE POLICY "Users can insert own wishlist items"
  ON wishlist_items FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM wishlists WHERE wishlists.id = wishlist_items.wishlist_id AND wishlists.user_id = auth.uid()
  ));

CREATE POLICY "Users can delete own wishlist items"
  ON wishlist_items FOR DELETE
  USING (EXISTS (
    SELECT 1 FROM wishlists WHERE wishlists.id = wishlist_items.wishlist_id AND wishlists.user_id = auth.uid()
  ));

-- ============================================
-- ORDERS
-- ============================================
CREATE POLICY "Users can view own orders"
  ON orders FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can create own orders"
  ON orders FOR INSERT
  WITH CHECK (auth.uid() = user_id AND partner_id IS NULL AND partner_referral_id IS NULL);

CREATE POLICY "Admins can view all orders"
  ON orders FOR SELECT
  USING (is_admin());

CREATE POLICY "Admins can update orders"
  ON orders FOR UPDATE
  USING (is_admin());

-- ============================================
-- ORDER ITEMS
-- ============================================
CREATE POLICY "Users can view own order items"
  ON order_items FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND orders.user_id = auth.uid()
  ));

CREATE POLICY "Users can insert own order items"
  ON order_items FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND orders.user_id = auth.uid()
  ));

CREATE POLICY "Admins can view all order items"
  ON order_items FOR SELECT
  USING (is_admin());

-- ============================================
-- REVIEWS
-- ============================================
CREATE POLICY "Anyone can view reviews"
  ON reviews FOR SELECT
  USING (true);

CREATE POLICY "Authenticated users can create reviews"
  ON reviews FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own reviews"
  ON reviews FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own reviews"
  ON reviews FOR DELETE
  USING (auth.uid() = user_id);

CREATE POLICY "Admins can manage reviews"
  ON reviews FOR ALL
  USING (is_admin());

-- ============================================
-- COUPONS (Public read active, Admin write)
-- ============================================
CREATE POLICY "Anyone can view active coupons"
  ON coupons FOR SELECT
  USING (is_active = true AND (expires_at IS NULL OR expires_at > NOW()));

CREATE POLICY "Admins can manage coupons"
  ON coupons FOR ALL
  USING (is_admin());

-- ============================================
-- COLLECTIONS (Public read, Admin write)
-- ============================================
CREATE POLICY "Anyone can view active collections"
  ON collections FOR SELECT
  USING (is_active = true);

CREATE POLICY "Admins can manage collections"
  ON collections FOR ALL
  USING (is_admin());

-- ============================================
-- COLLECTION PRODUCTS (Public read, Admin write)
-- ============================================
CREATE POLICY "Anyone can view collection products"
  ON collection_products FOR SELECT
  USING (true);

CREATE POLICY "Admins can manage collection products"
  ON collection_products FOR ALL
  USING (is_admin());

-- ============================================
-- INVENTORY LOG (Admin only)
-- ============================================
CREATE POLICY "Admins can view inventory log"
  ON inventory_log FOR SELECT
  USING (is_admin());

CREATE POLICY "Admins can insert inventory log"
  ON inventory_log FOR INSERT
  WITH CHECK (is_admin());

CREATE POLICY "Admins manage partner settings" ON partner_settings FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Customers view own partner application" ON partner_applications FOR SELECT USING (auth.uid() = user_id OR is_admin());
CREATE POLICY "Customers submit own partner application" ON partner_applications FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Admins manage partner applications" ON partner_applications FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Partners view own profile" ON partners FOR SELECT USING (auth.uid() = user_id OR is_admin());
CREATE POLICY "Admins manage partners" ON partners FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Partners view own referrals" ON partner_referrals FOR SELECT USING (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own attributions" ON partner_attributions FOR SELECT USING (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own commissions" ON partner_commissions FOR SELECT USING (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own ledger" ON partner_commission_ledger FOR SELECT USING (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Partners view own withdrawals" ON partner_withdrawals FOR SELECT USING (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND (p.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Admins manage withdrawals" ON partner_withdrawals FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Partners view own payment details" ON partner_payment_details FOR SELECT USING (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND p.user_id = auth.uid()) OR is_admin());
CREATE POLICY "Partners manage own payment details" ON partner_payment_details FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND p.user_id = auth.uid()));
CREATE POLICY "Partners update own payment details" ON partner_payment_details FOR UPDATE USING (EXISTS (SELECT 1 FROM partners p WHERE p.id = partner_id AND p.user_id = auth.uid()));
CREATE POLICY "Admins view partner notes" ON partner_notes FOR SELECT USING (is_admin());
CREATE POLICY "Admins manage partner notes" ON partner_notes FOR ALL USING (is_admin()) WITH CHECK (is_admin());
