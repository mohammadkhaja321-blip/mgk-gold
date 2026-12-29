-- =====================================================================
-- MGK GOLD COVERING — Product-Level Partner Commission Overrides
-- Additive, idempotent migration. Safe to re-run.
-- Does NOT modify historical commission snapshots or existing orders.
-- =====================================================================

BEGIN;

-- 1. Product-level commission override fields
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS partner_commission_type TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS partner_commission_percentage NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS partner_commission_updated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_partner_commission_type_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_partner_commission_type_check
      CHECK (partner_commission_type IN ('default', 'custom'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_partner_commission_pct_range'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_partner_commission_pct_range
      CHECK (
        partner_commission_percentage IS NULL
        OR (partner_commission_percentage >= 0 AND partner_commission_percentage <= 100)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_partner_commission_custom_required'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_partner_commission_custom_required
      CHECK (
        partner_commission_type = 'default'
        OR partner_commission_percentage IS NOT NULL
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_partner_commission_type
  ON public.products (partner_commission_type);

-- 2. Immutable product commission change history (audit trail)
CREATE TABLE IF NOT EXISTS public.product_commission_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  previous_type TEXT,
  previous_percentage NUMERIC(5,2),
  new_type TEXT NOT NULL CHECK (new_type IN ('default', 'custom')),
  new_percentage NUMERIC(5,2),
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_commission_history_product
  ON public.product_commission_history (product_id, created_at DESC);

-- 3. Per-order-item commission snapshots (preserves historical rates forever)
CREATE TABLE IF NOT EXISTS public.partner_commission_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  commission_id UUID NOT NULL REFERENCES public.partner_commissions(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  gross_line_paise BIGINT NOT NULL DEFAULT 0 CHECK (gross_line_paise >= 0),
  discount_share_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_share_paise >= 0),
  eligible_line_paise BIGINT NOT NULL DEFAULT 0 CHECK (eligible_line_paise >= 0),
  commission_source TEXT NOT NULL CHECK (commission_source IN ('default', 'custom', 'fixed')),
  commission_rate NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 100),
  commission_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (commission_amount_paise >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'available', 'paid', 'reversed', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, order_item_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_commission_items_partner
  ON public.partner_commission_items (partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_commission_items_product
  ON public.partner_commission_items (product_id);
CREATE INDEX IF NOT EXISTS idx_partner_commission_items_commission
  ON public.partner_commission_items (commission_id);

-- 4. RLS policies
ALTER TABLE public.product_commission_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_commission_items ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'partner_commission_items'
      AND policyname = 'Partners view own commission items'
  ) THEN
    CREATE POLICY "Partners view own commission items"
      ON public.partner_commission_items FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.partners p
          WHERE p.id = partner_commission_items.partner_id
            AND p.user_id = auth.uid()
        )
      );
  END IF;
END $$;

-- 5. Centralized integer-paise commission creation RPC (respects product overrides)
DROP FUNCTION IF EXISTS public.create_partner_commission_for_order(UUID);
CREATE OR REPLACE FUNCTION public.create_partner_commission_for_order(
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_settings public.partner_settings%ROWTYPE;
  v_partner public.partners%ROWTYPE;
  v_existing public.partner_commissions%ROWTYPE;
  v_commission_id UUID;
  v_global_rate NUMERIC(5,2) := 10;
  v_sales_mode TEXT := 'percentage';
  v_fixed_paise BIGINT := 0;
  v_allow_self BOOLEAN := false;
  v_subtotal_paise BIGINT := 0;
  v_discount_paise BIGINT := 0;
  v_discount_allocated BIGINT := 0;
  v_item_count INTEGER := 0;
  v_idx INTEGER := 0;
  v_line RECORD;
  v_gross_paise BIGINT;
  v_disc_share_paise BIGINT;
  v_eligible_paise BIGINT;
  v_rate NUMERIC(5,2);
  v_source TEXT;
  v_line_comm_paise BIGINT;
  v_total_eligible_paise BIGINT := 0;
  v_total_comm_paise BIGINT := 0;
  v_effective_rate NUMERIC(5,2) := 0;
  v_status TEXT := 'pending';
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'order_not_found');
  END IF;

  IF v_order.partner_id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'no_partner');
  END IF;

  IF v_order.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'not_paid');
  END IF;

  -- Idempotency: preserve historical commission snapshot if already created
  SELECT * INTO v_existing FROM public.partner_commissions WHERE order_id = p_order_id;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'commission_id', v_existing.id);
  END IF;

  SELECT * INTO v_partner FROM public.partners WHERE id = v_order.partner_id;
  IF NOT FOUND OR v_partner.status <> 'approved' THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'partner_not_active');
  END IF;

  SELECT * INTO v_settings FROM public.partner_settings WHERE id = true;
  IF FOUND THEN
    v_global_rate := COALESCE(v_settings.default_commission_rate, v_partner.commission_rate, 10);
    v_sales_mode := COALESCE(v_settings.sales_commission_type, 'percentage');
    v_fixed_paise := GREATEST(0, ROUND(COALESCE(v_settings.sales_fixed_commission_amount, 0) * 100)::BIGINT);
    v_allow_self := COALESCE(v_settings.allow_self_purchase, false);
  ELSE
    v_global_rate := COALESCE(v_partner.commission_rate, 10);
  END IF;

  IF NOT v_allow_self AND v_partner.user_id = v_order.user_id THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'self_purchase_disallowed');
  END IF;

  v_subtotal_paise := GREATEST(0, ROUND(COALESCE(v_order.subtotal, 0) * 100)::BIGINT);
  v_discount_paise := LEAST(
    v_subtotal_paise,
    GREATEST(0, ROUND(COALESCE(v_order.discount, 0) * 100)::BIGINT)
  );
  v_status := CASE WHEN v_order.status = 'delivered' THEN 'available' ELSE 'pending' END;

  SELECT COUNT(*) INTO v_item_count FROM public.order_items WHERE order_id = p_order_id;
  IF v_item_count = 0 THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'no_order_items');
  END IF;

  -- Insert header commission row first (unique per order_id enforces idempotency)
  INSERT INTO public.partner_commissions (
    partner_id,
    order_id,
    eligible_amount,
    commission_rate,
    commission_amount,
    status,
    available_at
  ) VALUES (
    v_partner.id,
    p_order_id,
    0,
    v_global_rate,
    0,
    v_status,
    CASE WHEN v_status = 'available' THEN NOW() ELSE NULL END
  )
  ON CONFLICT (order_id) DO NOTHING
  RETURNING id INTO v_commission_id;

  IF v_commission_id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true);
  END IF;

  -- Calculate per-item commission snapshots in strict integer paise
  FOR v_line IN
    SELECT
      oi.id AS order_item_id,
      oi.product_id,
      oi.quantity,
      oi.total_price,
      p.partner_commission_type,
      p.partner_commission_percentage
    FROM public.order_items oi
    LEFT JOIN public.products p ON p.id = oi.product_id
    WHERE oi.order_id = p_order_id
    ORDER BY oi.id
  LOOP
    v_idx := v_idx + 1;
    v_gross_paise := GREATEST(0, ROUND(COALESCE(v_line.total_price, 0) * 100)::BIGINT);

    -- Allocate order-level discount proportionally across lines; last line absorbs rounding remainder
    IF v_idx = v_item_count THEN
      v_disc_share_paise := GREATEST(0, LEAST(v_gross_paise, v_discount_paise - v_discount_allocated));
    ELSIF v_subtotal_paise > 0 THEN
      v_disc_share_paise := LEAST(
        v_gross_paise,
        ROUND((v_discount_paise::NUMERIC * v_gross_paise::NUMERIC) / v_subtotal_paise::NUMERIC)::BIGINT
      );
    ELSE
      v_disc_share_paise := 0;
    END IF;
    v_discount_allocated := v_discount_allocated + v_disc_share_paise;
    v_eligible_paise := GREATEST(0, v_gross_paise - v_disc_share_paise);

    IF v_sales_mode = 'fixed' THEN
      v_source := 'fixed';
      v_rate := 0;
      v_line_comm_paise := CASE WHEN v_idx = 1 THEN v_fixed_paise ELSE 0 END;
    ELSIF v_line.partner_commission_type = 'custom' AND v_line.partner_commission_percentage IS NOT NULL THEN
      v_source := 'custom';
      v_rate := v_line.partner_commission_percentage;
      v_line_comm_paise := ROUND((v_eligible_paise::NUMERIC * v_rate) / 100.0)::BIGINT;
    ELSE
      v_source := 'default';
      v_rate := v_global_rate;
      v_line_comm_paise := ROUND((v_eligible_paise::NUMERIC * v_rate) / 100.0)::BIGINT;
    END IF;

    INSERT INTO public.partner_commission_items (
      commission_id, order_id, order_item_id, product_id, partner_id,
      quantity, gross_line_paise, discount_share_paise, eligible_line_paise,
      commission_source, commission_rate, commission_amount_paise, status
    ) VALUES (
      v_commission_id, p_order_id, v_line.order_item_id, v_line.product_id, v_partner.id,
      v_line.quantity, v_gross_paise, v_disc_share_paise, v_eligible_paise,
      v_source, v_rate, v_line_comm_paise, v_status
    )
    ON CONFLICT (order_id, order_item_id) DO NOTHING;

    v_total_eligible_paise := v_total_eligible_paise + v_eligible_paise;
    v_total_comm_paise := v_total_comm_paise + v_line_comm_paise;
  END LOOP;

  IF v_total_eligible_paise > 0 THEN
    v_effective_rate := ROUND((v_total_comm_paise::NUMERIC * 100.0) / v_total_eligible_paise::NUMERIC, 2);
  ELSE
    v_effective_rate := 0;
  END IF;

  UPDATE public.partner_commissions
  SET eligible_amount = ROUND(v_total_eligible_paise::NUMERIC / 100.0, 2),
      commission_rate = v_effective_rate,
      commission_amount = ROUND(v_total_comm_paise::NUMERIC / 100.0, 2)
  WHERE id = v_commission_id;

  -- Credit ledger immediately if already delivered & paid
  IF v_status = 'available' AND v_total_comm_paise > 0 THEN
    INSERT INTO public.partner_commission_ledger (
      partner_id, commission_id, entry_type, amount, description, source_key
    ) VALUES (
      v_partner.id,
      v_commission_id,
      'commission_available',
      ROUND(v_total_comm_paise::NUMERIC / 100.0, 2),
      'Partner sales commission for order ' || v_order.order_number,
      'sale:' || p_order_id::TEXT
    )
    ON CONFLICT (source_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'commission_id', v_commission_id,
    'eligible_paise', v_total_eligible_paise,
    'commission_paise', v_total_comm_paise,
    'effective_rate', v_effective_rate,
    'status', v_status
  );
END;
$$;

-- 6. Keep partner_commission_items status in sync with order lifecycle
DROP FUNCTION IF EXISTS public.sync_partner_commission_for_order(UUID);
CREATE OR REPLACE FUNCTION public.sync_partner_commission_for_order(
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_comm public.partner_commissions%ROWTYPE;
  v_next_status TEXT;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'order_not_found');
  END IF;

  SELECT * INTO v_comm FROM public.partner_commissions WHERE order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'no_commission');
  END IF;

  IF v_order.status IN ('cancelled', 'returned') OR v_order.payment_status = 'refunded' THEN
    v_next_status := CASE WHEN v_order.payment_status = 'refunded' THEN 'refunded' ELSE 'reversed' END;

    IF v_comm.status NOT IN ('reversed', 'refunded') THEN
      UPDATE public.partner_commissions
      SET status = 'reversed', reversed_at = NOW()
      WHERE id = v_comm.id;

      UPDATE public.partner_commission_items
      SET status = v_next_status, updated_at = NOW()
      WHERE commission_id = v_comm.id;

      -- Reverse wallet credit idempotently if it was already credited
      IF v_comm.commission_amount > 0 AND EXISTS (
        SELECT 1 FROM public.partner_commission_ledger
        WHERE source_key = 'sale:' || p_order_id::TEXT
      ) THEN
        INSERT INTO public.partner_commission_ledger (
          partner_id, commission_id, entry_type, amount, description, source_key
        ) VALUES (
          v_comm.partner_id,
          v_comm.id,
          'commission_reversed',
          -ABS(v_comm.commission_amount),
          'Commission reversed for order ' || v_order.order_number,
          'sale_rev:' || p_order_id::TEXT
        )
        ON CONFLICT (source_key) DO NOTHING;
      END IF;
    END IF;
  ELSIF v_order.status = 'delivered' AND v_order.payment_status = 'paid' THEN
    IF v_comm.status = 'pending' THEN
      UPDATE public.partner_commissions
      SET status = 'available', available_at = NOW()
      WHERE id = v_comm.id;

      UPDATE public.partner_commission_items
      SET status = 'available', updated_at = NOW()
      WHERE commission_id = v_comm.id;

      IF v_comm.commission_amount > 0 THEN
        INSERT INTO public.partner_commission_ledger (
          partner_id, commission_id, entry_type, amount, description, source_key
        ) VALUES (
          v_comm.partner_id,
          v_comm.id,
          'commission_available',
          v_comm.commission_amount,
          'Partner sales commission for order ' || v_order.order_number,
          'sale:' || p_order_id::TEXT
        )
        ON CONFLICT (source_key) DO NOTHING;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'commission_id', v_comm.id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_partner_commission_for_order(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_partner_commission_for_order(UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_partner_commission_for_order(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.sync_partner_commission_for_order(UUID) TO service_role;

COMMIT;
