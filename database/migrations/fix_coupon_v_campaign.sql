-- =====================================================================
-- MGK GOLD COVERING — Fix Coupon RPC Unassigned RECORD Variables
-- Additive, idempotent migration. Safe to re-run.
-- Fixes: ERROR 55000: record "v_campaign" is not assigned yet
--   in public.reserve_coupon_for_order (and hardens v_assignment & v_settings)
-- Preserves all function signatures, table data, and concurrency locks.
-- =====================================================================

BEGIN;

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
  -- 1. Idempotency: same order + coupon already reserved or redeemed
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

  -- 2. Probe coupon campaign_id without assigning a RECORD prematurely
  SELECT campaign_id INTO v_coupon_campaign_id
  FROM public.coupons
  WHERE id = p_coupon_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon not found';
  END IF;

  -- 3. Consistent lock ordering: campaign (if linked) -> coupon -> assignment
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

  -- Guard against rare concurrent reassignment of campaign_id before coupon lock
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

  -- 4. Coupon active status & validity window
  IF NOT v_coupon.is_active OR v_coupon.status NOT IN ('active', 'scheduled') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon is no longer active';
  END IF;
  IF v_coupon.starts_at IS NOT NULL AND v_coupon.starts_at > NOW() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon is not active yet';
  END IF;
  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= NOW() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon has expired';
  END IF;

  -- 5. Global coupon usage limit (redeemed + actively reserved)
  IF v_coupon.usage_limit IS NOT NULL AND
     (v_coupon.usage_count + v_coupon.reserved_usage_count) >= v_coupon.usage_limit THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon has reached its redemption limit';
  END IF;

  -- 6. Coupon budget limit
  IF v_coupon.max_budget_paise IS NOT NULL AND
     (v_coupon.spent_budget_paise + v_coupon.reserved_budget_paise + v_total_claim_paise) > v_coupon.max_budget_paise THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'This coupon budget has been exhausted';
  END IF;

  -- 7. Campaign validation ONLY when v_has_campaign is true (never touches unassigned record)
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

  -- 8. Per-customer limit (redeemed + active reservations)
  IF v_coupon.per_customer_usage_limit IS NOT NULL THEN
    SELECT
      COALESCE((SELECT COUNT(*) FROM public.coupon_redemptions WHERE coupon_id = p_coupon_id AND customer_id = p_customer_id AND status IN ('redeemed', 'partially_refunded')), 0)
      + COALESCE((SELECT COUNT(*) FROM public.coupon_reservations WHERE coupon_id = p_coupon_id AND customer_id = p_customer_id AND status = 'RESERVED'), 0)
    INTO v_customer_used;
    IF v_customer_used >= v_coupon.per_customer_usage_limit THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'You have already reached the usage limit for this coupon';
    END IF;
  END IF;

  -- 9. Customer assignment check (separate NOT FOUND guard before reading fields)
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

  -- 10. Create reservation & increment held counters atomically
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

-- Also harden handle_coupon_order_reversal against missing promotion_settings row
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

REVOKE ALL ON FUNCTION public.reserve_coupon_for_order(UUID, UUID, UUID, TEXT, BIGINT, BIGINT, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_coupon_order_reversal(UUID, BOOLEAN, BIGINT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_coupon_for_order(UUID, UUID, UUID, TEXT, BIGINT, BIGINT, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.handle_coupon_order_reversal(UUID, BOOLEAN, BIGINT) TO service_role;

COMMIT;
