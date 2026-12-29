-- ============================================
-- MGK GOLD COVERING — Production Inventory Reservation System
-- Idempotent, deadlock-free, PostgreSQL-native (no Redis needed)
-- ============================================
-- Run this migration in your Supabase SQL Editor.
-- Safe to re-run.

BEGIN;

-- 1. Products: total_stock (= stock_quantity), reserved_stock, available_stock
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS reserved_stock INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_reserved_stock_nonneg'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_reserved_stock_nonneg CHECK (reserved_stock >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_reserved_lte_total'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_reserved_lte_total CHECK (reserved_stock <= stock_quantity);
  END IF;
END $$;

-- 2. Orders: idempotency, reservation lifecycle, reconciliation, restock guard
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS reservation_status TEXT NOT NULL DEFAULT 'NONE'
    CHECK (reservation_status IN ('NONE', 'ACTIVE', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
  ADD COLUMN IF NOT EXISTS reconciliation_status TEXT NOT NULL DEFAULT 'NONE'
    CHECK (reconciliation_status IN ('NONE', 'REFUND_REQUIRED', 'REFUND_INITIATED', 'REFUNDED')),
  ADD COLUMN IF NOT EXISTS inventory_restored_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_user_idempotency
  ON public.orders (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_active_razorpay_expiry
  ON public.orders (payment_expires_at)
  WHERE payment_provider = 'razorpay'
    AND reservation_status = 'ACTIVE'
    AND payment_status = 'pending';

-- 3. Inventory Reservations table
CREATE TABLE IF NOT EXISTS public.inventory_reservations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  sku TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
  payment_provider TEXT NOT NULL CHECK (payment_provider IN ('razorpay', 'cod')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  release_reason TEXT,
  UNIQUE (order_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_reservations_active_expiry
  ON public.inventory_reservations (expires_at)
  WHERE status = 'ACTIVE' AND expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_inventory_reservations_product_status
  ON public.inventory_reservations (product_id, status);

CREATE INDEX IF NOT EXISTS idx_inventory_reservations_order
  ON public.inventory_reservations (order_id);

-- 4. Payment Webhook Events table (idempotency + audit trail)
CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider TEXT NOT NULL DEFAULT 'razorpay',
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  razorpay_payment_id TEXT,
  razorpay_order_id TEXT,
  processing_status TEXT NOT NULL DEFAULT 'RECEIVED'
    CHECK (processing_status IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'RECONCILIATION_REQUIRED', 'FAILED')),
  error_message TEXT,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, event_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_order
  ON public.payment_webhook_events (order_id);

-- Enable RLS (service_role bypasses; customers can read only their own reservations)
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'inventory_reservations' AND policyname = 'Customers view own reservations'
  ) THEN
    CREATE POLICY "Customers view own reservations"
      ON public.inventory_reservations
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

-- ============================================
-- 5. Helper: Atomically release ACTIVE reservations for one order (idempotent)
-- ============================================
CREATE OR REPLACE FUNCTION public.release_order_reservation(
  p_order_id UUID,
  p_target_status TEXT DEFAULT 'RELEASED',
  p_reason TEXT DEFAULT 'released',
  p_actor_id UUID DEFAULT NULL,
  p_payment_status TEXT DEFAULT NULL,
  p_order_status TEXT DEFAULT 'cancelled'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_res RECORD;
  v_released_count INTEGER := 0;
BEGIN
  IF p_target_status NOT IN ('RELEASED', 'EXPIRED') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid target reservation status';
  END IF;

  SELECT id, user_id, status, payment_status, reservation_status
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found', 'released', 0);
  END IF;

  -- Lock active reservations in deterministic product_id order to prevent deadlocks
  FOR v_res IN
    SELECT id, product_id, quantity
    FROM public.inventory_reservations
    WHERE order_id = p_order_id
      AND status = 'ACTIVE'
    ORDER BY product_id
    FOR UPDATE
  LOOP
    -- Lock product row and decrement reserved_stock (never below 0)
    UPDATE public.products
    SET reserved_stock = GREATEST(0, reserved_stock - v_res.quantity)
    WHERE id = v_res.product_id;

    UPDATE public.inventory_reservations
    SET status = p_target_status,
        released_at = NOW(),
        release_reason = p_reason,
        updated_at = NOW()
    WHERE id = v_res.id
      AND status = 'ACTIVE';

    INSERT INTO public.inventory_log (
      product_id, change_quantity, reason, reference_id, created_by
    ) VALUES (
      v_res.product_id,
      v_res.quantity,
      p_reason,
      p_order_id::TEXT,
      COALESCE(p_actor_id, v_order.user_id)
    );

    v_released_count := v_released_count + 1;
  END LOOP;

  IF v_released_count > 0 THEN
    UPDATE public.orders
    SET reservation_status = p_target_status,
        status = CASE WHEN p_order_status IS NOT NULL THEN p_order_status ELSE status END,
        payment_status = CASE WHEN p_payment_status IS NOT NULL THEN p_payment_status ELSE payment_status END,
        failure_reason = CASE
          WHEN p_reason IS NOT NULL AND p_reason <> '' THEN p_reason
          ELSE failure_reason
        END,
        updated_at = NOW()
    WHERE id = p_order_id;

    RETURN jsonb_build_object('outcome', 'released', 'released', v_released_count, 'status', p_target_status);
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'already_finalized',
    'released', 0,
    'status', v_order.reservation_status
  );
END;
$$;

-- ============================================
-- 6. Worker: Expire overdue ACTIVE Razorpay reservations (multi-worker safe)
-- ============================================
CREATE OR REPLACE FUNCTION public.expire_inventory_reservations(p_limit INTEGER DEFAULT 100)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_expired_count INTEGER := 0;
  v_res JSONB;
BEGIN
  IF p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'p_limit must be between 1 and 1000';
  END IF;

  FOR v_order IN
    SELECT o.id, o.user_id
    FROM public.orders o
    WHERE o.payment_provider = 'razorpay'
      AND o.payment_status = 'pending'
      AND o.reservation_status = 'ACTIVE'
      AND o.payment_expires_at IS NOT NULL
      AND o.payment_expires_at <= NOW()
    ORDER BY o.payment_expires_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    v_res := public.release_order_reservation(
      v_order.id,
      'EXPIRED',
      'reservation_expired',
      v_order.user_id,
      'failed',
      'cancelled'
    );
    IF (v_res->>'released')::INTEGER > 0 THEN
      v_expired_count := v_expired_count + 1;
    END IF;
  END LOOP;

  RETURN v_expired_count;
END;
$$;

-- Backward-compatible alias for any existing caller
CREATE OR REPLACE FUNCTION public.expire_pending_razorpay_orders(p_limit INTEGER DEFAULT 100)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public.expire_inventory_reservations(p_limit);
END;
$$;

-- ============================================
-- 7. Confirm reservation on verified payment (idempotent + late-payment safe)
-- ============================================
CREATE OR REPLACE FUNCTION public.confirm_order_reservation(
  p_order_id UUID,
  p_payment_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_res RECORD;
  v_missing_product TEXT;
  v_active_count INTEGER := 0;
  v_confirmed_count INTEGER := 0;
BEGIN
  IF p_payment_id IS NULL OR LENGTH(TRIM(p_payment_id)) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'payment_id is required';
  END IF;

  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;

  -- Idempotency: already confirmed with same payment
  IF v_order.payment_status = 'paid' AND v_order.payment_id = p_payment_id THEN
    RETURN jsonb_build_object('outcome', 'already_confirmed', 'order_id', p_order_id);
  END IF;

  -- If already paid with a DIFFERENT payment_id, flag reconciliation
  IF v_order.payment_status = 'paid' THEN
    RETURN jsonb_build_object('outcome', 'duplicate_payment_conflict', 'order_id', p_order_id);
  END IF;

  -- Lock all reservations for this order in deterministic product_id order
  PERFORM 1
  FROM public.inventory_reservations
  WHERE order_id = p_order_id
  ORDER BY product_id
  FOR UPDATE;

  SELECT COUNT(*) INTO v_active_count
  FROM public.inventory_reservations
  WHERE order_id = p_order_id AND status = 'ACTIVE';

  IF v_active_count > 0 THEN
    -- Standard path: ACTIVE reservations exist -> deduct total_stock and release reserved_stock atomically
    FOR v_res IN
      SELECT r.id, r.product_id, r.quantity, p.stock_quantity, p.reserved_stock, p.name
      FROM public.inventory_reservations r
      JOIN public.products p ON p.id = r.product_id
      WHERE r.order_id = p_order_id
        AND r.status = 'ACTIVE'
      ORDER BY r.product_id
      FOR UPDATE OF r, p
    LOOP
      IF v_res.stock_quantity < v_res.quantity THEN
        -- Defensive guard against corrupt stock
        UPDATE public.orders
        SET payment_status = 'paid',
            payment_id = p_payment_id,
            status = 'cancelled',
            reconciliation_status = 'REFUND_REQUIRED',
            failure_reason = FORMAT('Stock insufficient on confirmation for %s', v_res.name),
            updated_at = NOW()
        WHERE id = p_order_id;
        RETURN jsonb_build_object(
          'outcome', 'refund_required',
          'reason', FORMAT('Insufficient stock for %s', v_res.name)
        );
      END IF;

      UPDATE public.products
      SET stock_quantity = stock_quantity - v_res.quantity,
          reserved_stock = GREATEST(0, reserved_stock - v_res.quantity)
      WHERE id = v_res.product_id;

      UPDATE public.inventory_reservations
      SET status = 'CONFIRMED',
          confirmed_at = NOW(),
          updated_at = NOW()
      WHERE id = v_res.id;

      INSERT INTO public.inventory_log (
        product_id, change_quantity, reason, reference_id, created_by
      ) VALUES (
        v_res.product_id,
        -v_res.quantity,
        'payment_confirmed',
        p_order_id::TEXT,
        v_order.user_id
      );

      v_confirmed_count := v_confirmed_count + 1;
    END LOOP;

    UPDATE public.orders
    SET payment_status = 'paid',
        payment_id = p_payment_id,
        status = 'confirmed',
        reservation_status = 'CONFIRMED',
        failure_reason = NULL,
        updated_at = NOW()
    WHERE id = p_order_id;

    RETURN jsonb_build_object('outcome', 'confirmed', 'confirmed_items', v_confirmed_count);
  END IF;

  -- Late-payment path: reservations already EXPIRED or RELEASED.
  -- Attempt atomic re-acquisition of available stock (all-or-nothing, sorted by product_id).
  SELECT p.name INTO v_missing_product
  FROM public.inventory_reservations r
  JOIN public.products p ON p.id = r.product_id
  WHERE r.order_id = p_order_id
    AND (NOT p.is_active OR (p.stock_quantity - p.reserved_stock) < r.quantity)
  ORDER BY r.product_id
  LIMIT 1
  FOR UPDATE OF p;

  IF v_missing_product IS NOT NULL THEN
    -- Stock already sold to another customer -> DO NOT oversell; trigger refund workflow
    UPDATE public.orders
    SET payment_status = 'paid',
        payment_id = p_payment_id,
        status = 'cancelled',
        reconciliation_status = 'REFUND_REQUIRED',
        failure_reason = FORMAT('Payment captured after reservation expired; %s is out of stock', v_missing_product),
        updated_at = NOW()
    WHERE id = p_order_id;

    RETURN jsonb_build_object(
      'outcome', 'refund_required',
      'reason', FORMAT('Payment arrived after reservation expired and %s is sold out', v_missing_product)
    );
  END IF;

  -- Stock is still available: re-acquire & permanently deduct
  FOR v_res IN
    SELECT r.id, r.product_id, r.quantity
    FROM public.inventory_reservations r
    JOIN public.products p ON p.id = r.product_id
    WHERE r.order_id = p_order_id
    ORDER BY r.product_id
    FOR UPDATE OF r, p
  LOOP
    UPDATE public.products
    SET stock_quantity = stock_quantity - v_res.quantity
    WHERE id = v_res.product_id
      AND (stock_quantity - reserved_stock) >= v_res.quantity;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Stock changed during late payment confirmation';
    END IF;

    UPDATE public.inventory_reservations
    SET status = 'CONFIRMED',
        confirmed_at = NOW(),
        release_reason = 'late_payment_reacquired',
        updated_at = NOW()
    WHERE id = v_res.id;

    INSERT INTO public.inventory_log (
      product_id, change_quantity, reason, reference_id, created_by
    ) VALUES (
      v_res.product_id,
      -v_res.quantity,
      'late_payment_confirmed',
      p_order_id::TEXT,
      v_order.user_id
    );

    v_confirmed_count := v_confirmed_count + 1;
  END LOOP;

  UPDATE public.orders
  SET payment_status = 'paid',
      payment_id = p_payment_id,
      status = 'confirmed',
      reservation_status = 'CONFIRMED',
      reconciliation_status = 'NONE',
      failure_reason = NULL,
      updated_at = NOW()
  WHERE id = p_order_id;

  RETURN jsonb_build_object('outcome', 'late_confirmed', 'confirmed_items', v_confirmed_count);
END;
$$;

-- ============================================
-- 8. Restore inventory on cancellation/restockable return of CONFIRMED order (idempotent)
-- ============================================
CREATE OR REPLACE FUNCTION public.restore_confirmed_order_inventory(
  p_order_id UUID,
  p_reason TEXT DEFAULT 'order_cancelled_restock',
  p_actor_id UUID DEFAULT NULL,
  p_restock BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_restored_count INTEGER := 0;
BEGIN
  SELECT id, user_id, reservation_status, inventory_restored_at
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found', 'restored', 0);
  END IF;

  -- Never restore twice
  IF v_order.inventory_restored_at IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'already_restored', 'restored', 0);
  END IF;

  -- If still ACTIVE (e.g. unpaid Razorpay or unshipped COD), release reservation instead
  IF v_order.reservation_status = 'ACTIVE' THEN
    RETURN public.release_order_reservation(
      p_order_id,
      'RELEASED',
      p_reason,
      p_actor_id,
      NULL,
      NULL
    );
  END IF;

  -- Do NOT auto-restock returned items marked non-restockable
  IF NOT p_restock THEN
    UPDATE public.orders
    SET inventory_restored_at = NOW(),
        updated_at = NOW()
    WHERE id = p_order_id;
    RETURN jsonb_build_object('outcome', 'skipped_non_restockable', 'restored', 0);
  END IF;

  IF v_order.reservation_status = 'CONFIRMED' THEN
    FOR v_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = p_order_id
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
        p_reason,
        p_order_id::TEXT,
        COALESCE(p_actor_id, v_order.user_id)
      );

      v_restored_count := v_restored_count + 1;
    END LOOP;

    UPDATE public.orders
    SET inventory_restored_at = NOW(),
        updated_at = NOW()
    WHERE id = p_order_id;
  END IF;

  RETURN jsonb_build_object('outcome', 'restored', 'restored', v_restored_count);
END;
$$;

-- ============================================
-- 9. Atomic Admin Stock Adjustment (protects active reservations!)
-- ============================================
CREATE OR REPLACE FUNCTION public.adjust_product_stock(
  p_product_id UUID,
  p_change_quantity INTEGER,
  p_reason TEXT,
  p_reference_id TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_product RECORD;
  v_next_total INTEGER;
BEGIN
  IF p_change_quantity = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'changeQuantity cannot be 0';
  END IF;

  SELECT id, name, sku, stock_quantity, reserved_stock
  INTO v_product
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Product not found';
  END IF;

  v_next_total := v_product.stock_quantity + p_change_quantity;
  IF v_next_total < 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = FORMAT('Insufficient stock. Current total: %s', v_product.stock_quantity);
  END IF;
  IF v_next_total < v_product.reserved_stock THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = FORMAT(
        'Cannot reduce total stock to %s because %s unit(s) are currently reserved by active orders.',
        v_next_total,
        v_product.reserved_stock
      );
  END IF;

  UPDATE public.products
  SET stock_quantity = v_next_total
  WHERE id = p_product_id;

  INSERT INTO public.inventory_log (
    product_id, change_quantity, reason, reference_id, created_by
  ) VALUES (
    p_product_id, p_change_quantity, p_reason, p_reference_id, p_actor_id
  );

  RETURN jsonb_build_object(
    'product_id', p_product_id,
    'total_stock', v_next_total,
    'reserved_stock', v_product.reserved_stock,
    'available_stock', v_next_total - v_product.reserved_stock
  );
END;
$$;

-- ============================================
-- 10. Atomic Checkout Order Creation + Inventory Reservation
--     (idempotent, sorted lock order, all-or-nothing multi-product cart)
-- ============================================
CREATE OR REPLACE FUNCTION public.create_customer_order(
  p_address_id UUID,
  p_payment_provider TEXT,
  p_notes TEXT DEFAULT NULL,
  p_partner_session_id TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_reservation_minutes INTEGER DEFAULT 10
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
  v_existing_order_id UUID;
  v_partner_id UUID;
  v_partner_referral_id UUID;
  v_promotion RECORD;
  v_check RECORD;
  v_expected_items INTEGER;
  v_inserted_items INTEGER;
  v_expires_at TIMESTAMPTZ;
  v_ttl_minutes INTEGER := LEAST(60, GREATEST(1, COALESCE(p_reservation_minutes, 10)));
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'Authentication required';
  END IF;
  IF p_payment_provider IS NULL OR p_payment_provider NOT IN ('razorpay', 'cod') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unsupported payment provider';
  END IF;

  -- Duplicate checkout submission check (idempotency)
  IF p_idempotency_key IS NOT NULL AND LENGTH(TRIM(p_idempotency_key)) > 0 THEN
    SELECT id INTO v_existing_order_id
    FROM public.orders
    WHERE user_id = v_user_id
      AND idempotency_key = TRIM(p_idempotency_key);
    IF v_existing_order_id IS NOT NULL THEN
      RETURN (
        SELECT to_jsonb(o) || jsonb_build_object(
          'items',
          COALESCE(jsonb_agg(to_jsonb(oi)) FILTER (WHERE oi.id IS NOT NULL), '[]'::JSONB)
        )
        FROM public.orders o
        LEFT JOIN public.order_items oi ON oi.order_id = o.id
        WHERE o.id = v_existing_order_id
        GROUP BY o.id
      );
    END IF;
  END IF;

  -- Free any overdue reservations first so available stock is accurate
  PERFORM public.expire_inventory_reservations(200);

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

  -- Lock cart items + products in deterministic ascending product_id order (deadlock-free)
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

  -- Validate every product and report the exact unavailable product name
  FOR v_check IN
    SELECT p.id, p.name, p.is_active, p.stock_quantity, p.reserved_stock, ci.quantity
    FROM public.cart_items ci
    JOIN public.products p ON p.id = ci.product_id
    WHERE ci.cart_id = v_cart_id
    ORDER BY p.id
  LOOP
    IF NOT v_check.is_active THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = FORMAT('"%s" is no longer available. Remove it from your cart to continue.', v_check.name);
    END IF;
    IF (v_check.stock_quantity - v_check.reserved_stock) < v_check.quantity THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = FORMAT(
          'Insufficient stock for "%s". Only %s available right now.',
          v_check.name,
          GREATEST(0, v_check.stock_quantity - v_check.reserved_stock)
        );
    END IF;
  END LOOP;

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

  v_expires_at := CASE
    WHEN p_payment_provider = 'razorpay' THEN NOW() + make_interval(mins => v_ttl_minutes)
    ELSE NULL
  END;

  v_order_number := 'MGK-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' ||
    UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8));

  INSERT INTO public.orders (
    user_id, order_number, status, payment_status, payment_provider,
    subtotal, discount, shipping_fee, tax, total, shipping_address, notes,
    partner_id, partner_referral_id, attribution_source,
    payment_expires_at, idempotency_key, reservation_status
  ) VALUES (
    v_user_id,
    v_order_number,
    CASE WHEN p_payment_provider = 'cod' THEN 'confirmed' ELSE 'pending' END,
    'pending',
    p_payment_provider,
    v_subtotal,
    v_discount,
    v_shipping_fee,
    0,
    v_total,
    v_address,
    p_notes,
    v_partner_id,
    v_partner_referral_id,
    CASE WHEN v_partner_id IS NOT NULL THEN 'partner_link' ELSE NULL END,
    v_expires_at,
    NULLIF(TRIM(COALESCE(p_idempotency_key, '')), ''),
    'ACTIVE'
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

  GET DIAGNOSTICS v_inserted_items = ROW_COUNT;
  IF v_inserted_items <> v_expected_items THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Cart changed while creating the order';
  END IF;

  -- Create reservation records (all-or-nothing)
  INSERT INTO public.inventory_reservations (
    user_id, order_id, product_id, sku, quantity, status, payment_provider, expires_at
  )
  SELECT
    v_user_id, v_order_id, p.id, p.sku, ci.quantity, 'ACTIVE', p_payment_provider, v_expires_at
  FROM public.cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.cart_id = v_cart_id
  ORDER BY p.id;

  -- Atomically increment reserved_stock with conditional available-stock check
  UPDATE public.products p
  SET reserved_stock = p.reserved_stock + ci.quantity
  FROM public.cart_items ci
  WHERE ci.cart_id = v_cart_id
    AND ci.product_id = p.id
    AND p.is_active
    AND (p.stock_quantity - p.reserved_stock) >= ci.quantity;

  GET DIAGNOSTICS v_inserted_items = ROW_COUNT;
  IF v_inserted_items <> v_expected_items THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Insufficient stock to reserve the order';
  END IF;

  INSERT INTO public.inventory_log (
    product_id, change_quantity, reason, reference_id, created_by
  )
  SELECT
    ci.product_id,
    -ci.quantity,
    CASE WHEN p_payment_provider = 'razorpay' THEN 'checkout_reservation' ELSE 'cod_reservation' END,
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

-- ============================================
-- 11. Cart RPCs: Check available_stock WITHOUT reserving inventory!
--     Multiple customers can add stock=1 to their carts; reservation occurs at checkout.
-- ============================================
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
  v_available INTEGER;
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

  SELECT GREATEST(0, stock_quantity - reserved_stock), is_active
  INTO v_available, v_active
  FROM public.products
  WHERE id = p_product_id;

  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Product is unavailable';
  END IF;

  INSERT INTO public.cart_items AS existing_item (cart_id, product_id, quantity)
  VALUES (v_cart_id, p_product_id, p_quantity)
  ON CONFLICT (cart_id, product_id)
  DO UPDATE SET quantity = existing_item.quantity + EXCLUDED.quantity
  RETURNING quantity INTO v_quantity;

  IF v_quantity > 99 OR v_quantity > v_available THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = FORMAT('Only %s units of this product are currently available', v_available);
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
  v_available INTEGER;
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

  SELECT GREATEST(0, p.stock_quantity - p.reserved_stock), p.is_active
  INTO v_available, v_active
  FROM public.cart_items ci
  JOIN public.products p ON p.id = ci.product_id
  WHERE ci.id = p_item_id
    AND ci.cart_id = v_cart_id;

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
  IF p_quantity > v_available THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = FORMAT('Only %s units of this product are currently available', v_available);
  END IF;

  UPDATE public.cart_items SET quantity = p_quantity WHERE id = p_item_id;
END;
$$;

-- ============================================
-- 12. Grants (least privilege)
-- ============================================
REVOKE ALL ON FUNCTION public.release_order_reservation(UUID, TEXT, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_inventory_reservations(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_pending_razorpay_orders(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_order_reservation(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_confirmed_order_inventory(UUID, TEXT, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.adjust_product_stock(UUID, INTEGER, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_customer_order(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_customer_cart_item(UUID, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_customer_cart_item_quantity(UUID, INTEGER) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_customer_order(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_customer_cart_item(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_customer_cart_item_quantity(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_order_reservation(UUID, TEXT, TEXT, UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_inventory_reservations(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_pending_razorpay_orders(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_order_reservation(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_confirmed_order_inventory(UUID, TEXT, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.adjust_product_stock(UUID, INTEGER, TEXT, TEXT, UUID) TO service_role;

COMMIT;
