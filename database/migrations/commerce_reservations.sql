BEGIN;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_orders_pending_payment_expiry
  ON public.orders (payment_expires_at)
  WHERE payment_provider = 'razorpay'
    AND payment_status = 'pending'
    AND status = 'pending';

CREATE OR REPLACE FUNCTION public.expire_pending_razorpay_orders(p_limit INTEGER DEFAULT 100)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_expired_count INTEGER := 0;
BEGIN
  IF p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'p_limit must be between 1 and 1000';
  END IF;

  FOR v_order IN
    SELECT id, user_id
    FROM public.orders
    WHERE payment_provider = 'razorpay'
      AND payment_status = 'pending'
      AND status = 'pending'
      AND payment_expires_at <= NOW()
    ORDER BY payment_expires_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    FOR v_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = v_order.id
        AND product_id IS NOT NULL
      ORDER BY product_id
    LOOP
      UPDATE public.products
      SET stock_quantity = stock_quantity + v_item.quantity
      WHERE id = v_item.product_id;

      INSERT INTO public.inventory_log (
        product_id, change_quantity, reason, reference_id, created_by
      ) VALUES (
        v_item.product_id,
        v_item.quantity,
        'payment_reservation_expired',
        v_order.id::TEXT,
        v_order.user_id
      );
    END LOOP;

    UPDATE public.orders
    SET payment_status = 'failed',
        status = 'cancelled',
        updated_at = NOW()
    WHERE id = v_order.id
      AND payment_status = 'pending'
      AND status = 'pending';

    v_expired_count := v_expired_count + 1;
  END LOOP;

  RETURN v_expired_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_customer_order(
  p_address_id UUID,
  p_payment_provider TEXT,
  p_notes TEXT DEFAULT NULL,
  p_partner_session_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_cart_id UUID;
  v_address JSONB;
  v_subtotal NUMERIC(10,2);
  v_shipping_fee NUMERIC(10,2);
  v_discount NUMERIC(10,2) := 0;
  v_total NUMERIC(10,2);
  v_order_id UUID;
  v_order_number TEXT;
  v_partner_id UUID;
  v_partner_referral_id UUID;
  v_promotion RECORD;
  v_item RECORD;
  v_expected_items INTEGER;
  v_updated_items INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'Authentication required';
  END IF;
  IF p_payment_provider IS NULL OR p_payment_provider NOT IN ('razorpay', 'cod') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unsupported payment provider';
  END IF;

  PERFORM public.expire_pending_razorpay_orders(1000);

  SELECT to_jsonb(a) INTO v_address
  FROM public.addresses a
  WHERE a.id = p_address_id
    AND a.user_id = v_user_id;
  IF v_address IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Address not found';
  END IF;

  INSERT INTO public.carts (user_id)
  VALUES (v_user_id)
  ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
  RETURNING id INTO v_cart_id;

  PERFORM ci.id
  FROM public.cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.cart_id = v_cart_id
  ORDER BY p.id
  FOR UPDATE OF ci, p;

  SELECT COUNT(*) INTO v_expected_items
  FROM public.cart_items
  WHERE cart_id = v_cart_id;
  IF v_expected_items = 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Cart is empty';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    WHERE ci.cart_id = v_cart_id
      AND (NOT p.is_active OR p.stock_quantity < ci.quantity)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'A cart item is unavailable or has insufficient stock';
  END IF;

  SELECT COALESCE(SUM(p.price * ci.quantity), 0)::NUMERIC(10,2)
  INTO v_subtotal
  FROM public.cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.cart_id = v_cart_id;

  v_shipping_fee := CASE WHEN v_subtotal >= 999 THEN 0 ELSE 99 END;

  IF p_payment_provider = 'razorpay' THEN
    SELECT enabled, discount_type, discount_value
    INTO v_promotion
    FROM public.payment_promotions
    WHERE provider = 'razorpay';

    IF FOUND AND v_promotion.enabled THEN
      IF v_promotion.discount_type = 'percentage' THEN
        v_discount := v_subtotal * v_promotion.discount_value / 100;
      ELSE
        v_discount := v_promotion.discount_value;
      END IF;
      v_discount := LEAST(v_subtotal, GREATEST(0, v_discount));
    END IF;
  END IF;

  v_total := v_subtotal - v_discount + v_shipping_fee;
  IF p_payment_provider = 'cod' THEN
    v_total := ROUND(v_total);
  END IF;

  IF p_partner_session_id IS NOT NULL THEN
    SELECT id, partner_id
    INTO v_partner_referral_id, v_partner_id
    FROM public.partner_attributions
    WHERE session_id = p_partner_session_id
      AND is_active
      AND expires_at > NOW()
      AND (customer_id IS NULL OR customer_id = v_user_id)
    FOR UPDATE;

    IF v_partner_id IS NOT NULL THEN
      UPDATE public.partner_attributions
      SET customer_id = v_user_id
      WHERE id = v_partner_referral_id;
    END IF;
  END IF;

  v_order_number := 'MGK-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' ||
    UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8));

  INSERT INTO public.orders (
    user_id, order_number, status, payment_status, payment_provider,
    subtotal, discount, shipping_fee, tax, total, shipping_address, notes,
    partner_id, partner_referral_id, attribution_source, payment_expires_at
  ) VALUES (
    v_user_id, v_order_number, 'pending', 'pending', p_payment_provider,
    v_subtotal, v_discount, v_shipping_fee, 0, v_total, v_address, p_notes,
    v_partner_id, v_partner_referral_id,
    CASE WHEN v_partner_id IS NOT NULL THEN 'partner_link' ELSE NULL END,
    CASE WHEN p_payment_provider = 'razorpay' THEN NOW() + INTERVAL '15 minutes' ELSE NULL END
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.order_items (
    order_id, product_id, product_name_snapshot, product_image_snapshot,
    quantity, unit_price, total_price
  )
  SELECT
    v_order_id, p.id, p.name, p.cloudinary_image,
    ci.quantity, p.price, p.price * ci.quantity
  FROM public.cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.cart_id = v_cart_id;

  GET DIAGNOSTICS v_updated_items = ROW_COUNT;
  IF v_updated_items <> v_expected_items THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Cart changed while creating the order';
  END IF;

  UPDATE public.products p
  SET stock_quantity = p.stock_quantity - ci.quantity
  FROM public.cart_items ci
  WHERE ci.cart_id = v_cart_id
    AND ci.product_id = p.id
    AND p.is_active
    AND p.stock_quantity >= ci.quantity;

  GET DIAGNOSTICS v_updated_items = ROW_COUNT;
  IF v_updated_items <> v_expected_items THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Insufficient stock to reserve the order';
  END IF;

  INSERT INTO public.inventory_log (
    product_id, change_quantity, reason, reference_id, created_by
  )
  SELECT
    ci.product_id,
    -ci.quantity,
    CASE WHEN p_payment_provider = 'razorpay' THEN 'payment_reservation' ELSE 'order_placed' END,
    v_order_id::TEXT,
    v_user_id
  FROM public.cart_items ci
  WHERE ci.cart_id = v_cart_id;

  DELETE FROM public.cart_items WHERE cart_id = v_cart_id;

  RETURN (
    SELECT to_jsonb(o) || jsonb_build_object(
      'items',
      COALESCE(
        jsonb_agg(to_jsonb(oi)) FILTER (WHERE oi.id IS NOT NULL),
        '[]'::JSONB
      )
    )
    FROM public.orders o
    LEFT JOIN public.order_items oi ON oi.order_id = o.id
    WHERE o.id = v_order_id
    GROUP BY o.id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.add_customer_cart_item(
  p_product_id UUID,
  p_quantity INTEGER
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_cart_id UUID;
  v_stock INTEGER;
  v_active BOOLEAN;
  v_quantity INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'Authentication required';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 99 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Quantity must be between 1 and 99';
  END IF;

  INSERT INTO public.carts (user_id)
  VALUES (v_user_id)
  ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
  RETURNING id INTO v_cart_id;

  SELECT stock_quantity, is_active INTO v_stock, v_active
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Product is unavailable';
  END IF;

  INSERT INTO public.cart_items AS existing_item (cart_id, product_id, quantity)
  VALUES (v_cart_id, p_product_id, p_quantity)
  ON CONFLICT (cart_id, product_id)
  DO UPDATE SET quantity = existing_item.quantity + EXCLUDED.quantity
  RETURNING quantity INTO v_quantity;

  IF v_quantity > 99 OR v_quantity > v_stock THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = FORMAT('Only %s units of this product are available', v_stock);
  END IF;

  RETURN v_quantity;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_customer_cart_item_quantity(
  p_item_id UUID,
  p_quantity INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_cart_id UUID;
  v_product_id UUID;
  v_stock INTEGER;
  v_active BOOLEAN;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'Authentication required';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 0 OR p_quantity > 99 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Quantity must be between 0 and 99';
  END IF;

  SELECT id INTO v_cart_id
  FROM public.carts
  WHERE user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Cart item not found';
  END IF;

  SELECT ci.product_id, p.stock_quantity, p.is_active
  INTO v_product_id, v_stock, v_active
  FROM public.cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.id = p_item_id
    AND ci.cart_id = v_cart_id
  FOR UPDATE OF ci, p;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Cart item not found';
  END IF;

  IF p_quantity = 0 THEN
    DELETE FROM public.cart_items WHERE id = p_item_id;
    RETURN;
  END IF;
  IF NOT v_active THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Product is unavailable';
  END IF;
  IF p_quantity > v_stock THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = FORMAT('Only %s units of this product are available', v_stock);
  END IF;

  UPDATE public.cart_items SET quantity = p_quantity WHERE id = p_item_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_customer_wishlist(
  p_product_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_wishlist_id UUID;
  v_product_active BOOLEAN;
  v_item_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'Authentication required';
  END IF;

  SELECT is_active INTO v_product_active
  FROM public.products
  WHERE id = p_product_id
  FOR SHARE;
  IF NOT FOUND OR NOT v_product_active THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Product is unavailable';
  END IF;

  INSERT INTO public.wishlists (user_id)
  VALUES (v_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT id INTO v_wishlist_id
  FROM public.wishlists
  WHERE user_id = v_user_id
  FOR UPDATE;

  SELECT id INTO v_item_id
  FROM public.wishlist_items
  WHERE wishlist_id = v_wishlist_id
    AND product_id = p_product_id;

  IF v_item_id IS NOT NULL THEN
    DELETE FROM public.wishlist_items WHERE id = v_item_id;
    RETURN FALSE;
  END IF;

  INSERT INTO public.wishlist_items (wishlist_id, product_id)
  VALUES (v_wishlist_id, p_product_id)
  ON CONFLICT (wishlist_id, product_id) DO NOTHING;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_pending_razorpay_orders(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_customer_order(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_customer_cart_item(UUID, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_customer_cart_item_quantity(UUID, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.toggle_customer_wishlist(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_customer_order(UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_customer_cart_item(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_customer_cart_item_quantity(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_customer_wishlist(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_pending_razorpay_orders(INTEGER) TO service_role;

COMMIT;

-- Schedule public.expire_pending_razorpay_orders(1000) once per minute using
-- Supabase Cron after this migration is reviewed and applied to the target DB.
