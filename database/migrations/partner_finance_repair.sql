-- =====================================================================
-- MGK GOLD COVERING — Partner Finance, Withdrawals & Audit Repair
-- Additive, idempotent migration. Safe to re-run.
-- Does NOT delete existing withdrawals, commissions, or ledger balances.
-- =====================================================================

BEGIN;

-- 1. Extend public.partner_withdrawals additively for full lifecycle traceability
ALTER TABLE public.partner_withdrawals
  ADD COLUMN IF NOT EXISTS previous_status TEXT,
  ADD COLUMN IF NOT EXISTS available_balance_before_paise BIGINT,
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS paid_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- Safely widen status check to include under_review & failed while keeping all existing values
ALTER TABLE public.partner_withdrawals DROP CONSTRAINT IF EXISTS partner_withdrawals_status_check;
ALTER TABLE public.partner_withdrawals
  ADD CONSTRAINT partner_withdrawals_status_check
  CHECK (status IN ('pending', 'under_review', 'accepted', 'processing', 'credited', 'rejected', 'failed', 'cancelled'));

-- 2. Partner notifications table (idempotent alerts)
CREATE TABLE IF NOT EXISTS public.partner_notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  transaction_id TEXT,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partner_notifications_partner
  ON public.partner_notifications (partner_id, created_at DESC);

-- 3. Partner financial audit log
CREATE TABLE IF NOT EXISTS public.partner_audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partner_audit_logs_partner
  ON public.partner_audit_logs (partner_id, created_at DESC);

-- 4. RLS for partner_notifications and partner_audit_logs
ALTER TABLE public.partner_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'partner_notifications'
      AND policyname = 'Partners view own notifications'
  ) THEN
    CREATE POLICY "Partners view own notifications"
      ON public.partner_notifications FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.partners p
          WHERE p.id = partner_notifications.partner_id
            AND p.user_id = auth.uid()
        )
      );
  END IF;
END $$;

-- 5. Atomic withdrawal request RPC (validates payout details, prevents duplicate pending requests, stores snapshot)
CREATE OR REPLACE FUNCTION public.request_partner_withdrawal(p_amount NUMERIC)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_partner_id UUID;
  v_minimum NUMERIC;
  v_available NUMERIC;
  v_amount_paise BIGINT;
  v_available_paise BIGINT;
  v_payment public.partner_payment_details%ROWTYPE;
  v_method TEXT := 'bank';
  v_withdrawal_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Withdrawal amount must be greater than zero.';
  END IF;

  v_amount_paise := ROUND(p_amount * 100)::BIGINT;

  SELECT id INTO v_partner_id
  FROM public.partners
  WHERE user_id = auth.uid() AND status = 'approved'
  FOR UPDATE;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Approved partner account required.';
  END IF;

  -- Require saved payout details before requesting withdrawal
  SELECT * INTO v_payment
  FROM public.partner_payment_details
  WHERE partner_id = v_partner_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Please save your bank account or UPI payout details before requesting a withdrawal.';
  END IF;
  v_method := CASE
    WHEN v_payment.upi_id IS NOT NULL AND TRIM(v_payment.upi_id) <> '' AND (v_payment.bank_account_number IS NULL OR TRIM(v_payment.bank_account_number) = '') THEN 'upi'
    ELSE 'bank'
  END;

  -- Prevent duplicate active withdrawal request awaiting review
  IF EXISTS (
    SELECT 1 FROM public.partner_withdrawals
    WHERE partner_id = v_partner_id
      AND status IN ('pending', 'under_review')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'You already have a withdrawal request awaiting admin review. Wait for it to be processed or cancel it first.';
  END IF;

  SELECT minimum_withdrawal INTO v_minimum FROM public.partner_settings WHERE id = true;
  v_minimum := COALESCE(v_minimum, 100);

  SELECT COALESCE(SUM(amount), 0) INTO v_available
  FROM public.partner_commission_ledger
  WHERE partner_id = v_partner_id;

  v_available_paise := ROUND(v_available * 100)::BIGINT;

  IF v_amount_paise < ROUND(v_minimum * 100)::BIGINT THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = FORMAT('Minimum withdrawal amount is ₹%s.', v_minimum);
  END IF;

  IF v_amount_paise > v_available_paise THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Requested amount exceeds your available withdrawal balance.';
  END IF;

  INSERT INTO public.partner_withdrawals (
    partner_id,
    request_amount,
    status,
    available_balance_before_paise,
    payment_method
  ) VALUES (
    v_partner_id,
    ROUND(v_amount_paise::NUMERIC / 100.0, 2),
    'pending',
    v_available_paise,
    v_method
  ) RETURNING id INTO v_withdrawal_id;

  INSERT INTO public.partner_commission_ledger (
    partner_id, withdrawal_id, entry_type, amount, description, source_key, created_by
  ) VALUES (
    v_partner_id,
    v_withdrawal_id,
    'withdrawal_reserved',
    -ROUND(v_amount_paise::NUMERIC / 100.0, 2),
    'Withdrawal requested and amount reserved',
    'wd_res:' || v_withdrawal_id::TEXT,
    auth.uid()
  );

  INSERT INTO public.partner_audit_logs (
    actor_id, partner_id, entity_type, entity_id, action, previous_status, new_status, metadata
  ) VALUES (
    auth.uid(), v_partner_id, 'withdrawal', v_withdrawal_id::TEXT, 'withdrawal_requested', NULL, 'pending',
    jsonb_build_object('amount_paise', v_amount_paise, 'available_before_paise', v_available_paise, 'payment_method', v_method)
  );

  INSERT INTO public.partner_notifications (
    partner_id, transaction_id, event_type, title, message, dedupe_key
  ) VALUES (
    v_partner_id,
    v_withdrawal_id::TEXT,
    'withdrawal_requested',
    'Withdrawal request submitted',
    FORMAT('Your withdrawal request for ₹%s has been received and is awaiting admin review.', TO_CHAR(v_amount_paise::NUMERIC / 100.0, 'FM999999990.00')),
    'wd_req:' || v_withdrawal_id::TEXT
  ) ON CONFLICT (dedupe_key) DO NOTHING;

  RETURN v_withdrawal_id;
END;
$$;

-- 6. Safe partner cancel RPC (idempotent, restores reserved balance)
CREATE OR REPLACE FUNCTION public.cancel_partner_withdrawal(p_withdrawal_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_withdrawal public.partner_withdrawals%ROWTYPE;
BEGIN
  SELECT w.* INTO v_withdrawal
  FROM public.partner_withdrawals w
  JOIN public.partners p ON p.id = w.partner_id
  WHERE w.id = p_withdrawal_id AND p.user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR v_withdrawal.status <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Only pending withdrawal requests can be cancelled.';
  END IF;

  UPDATE public.partner_withdrawals
  SET previous_status = v_withdrawal.status,
      status = 'cancelled',
      updated_at = NOW()
  WHERE id = p_withdrawal_id;

  INSERT INTO public.partner_commission_ledger (
    partner_id, withdrawal_id, entry_type, amount, description, source_key, created_by
  ) VALUES (
    v_withdrawal.partner_id,
    v_withdrawal.id,
    'withdrawal_cancelled',
    v_withdrawal.request_amount,
    'Withdrawal cancelled by partner and balance restored',
    'wd_rel:' || v_withdrawal.id::TEXT,
    auth.uid()
  ) ON CONFLICT (source_key) DO NOTHING;

  INSERT INTO public.partner_audit_logs (
    actor_id, partner_id, entity_type, entity_id, action, previous_status, new_status
  ) VALUES (
    auth.uid(), v_withdrawal.partner_id, 'withdrawal', v_withdrawal.id::TEXT, 'partner_cancelled', v_withdrawal.status, 'cancelled'
  );
END;
$$;

-- 7. Atomic admin withdrawal transition RPC (strict state machine, idempotent release, audit + notification)
CREATE OR REPLACE FUNCTION public.admin_transition_partner_withdrawal(
  p_withdrawal_id UUID,
  p_new_status TEXT,
  p_actor_id UUID,
  p_admin_comment TEXT DEFAULT NULL,
  p_transaction_reference TEXT DEFAULT NULL,
  p_rejection_reason TEXT DEFAULT NULL,
  p_failure_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_w public.partner_withdrawals%ROWTYPE;
  v_allowed BOOLEAN := false;
  v_release_balance BOOLEAN := false;
  v_title TEXT;
  v_message TEXT;
  v_updated public.partner_withdrawals%ROWTYPE;
BEGIN
  SELECT * INTO v_w
  FROM public.partner_withdrawals
  WHERE id = p_withdrawal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Withdrawal request not found.';
  END IF;

  -- Idempotency: reject duplicate same-status transitions safely
  IF v_w.status = p_new_status THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'withdrawal', to_jsonb(v_w));
  END IF;

  -- Strict state machine
  IF v_w.status = 'pending' AND p_new_status IN ('under_review', 'accepted', 'rejected', 'cancelled') THEN
    v_allowed := true;
  ELSIF v_w.status = 'under_review' AND p_new_status IN ('accepted', 'rejected', 'cancelled') THEN
    v_allowed := true;
  ELSIF v_w.status = 'accepted' AND p_new_status IN ('processing', 'credited', 'cancelled', 'rejected') THEN
    v_allowed := true;
  ELSIF v_w.status = 'processing' AND p_new_status IN ('credited', 'failed') THEN
    v_allowed := true;
  ELSIF v_w.status = 'failed' AND p_new_status IN ('processing', 'cancelled') THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = FORMAT('Cannot transition withdrawal from "%s" to "%s".', v_w.status, p_new_status);
  END IF;

  IF p_new_status = 'rejected' AND (p_rejection_reason IS NULL OR TRIM(p_rejection_reason) = '') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'A rejection reason is required when rejecting a withdrawal.';
  END IF;

  IF p_new_status = 'credited' AND (p_transaction_reference IS NULL OR TRIM(p_transaction_reference) = '') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'A payout transaction reference is required before marking a withdrawal as Paid.';
  END IF;

  v_release_balance := p_new_status IN ('rejected', 'failed', 'cancelled');

  UPDATE public.partner_withdrawals
  SET previous_status = v_w.status,
      status = p_new_status,
      admin_comment = COALESCE(NULLIF(TRIM(p_admin_comment), ''), admin_comment),
      transaction_reference = COALESCE(NULLIF(TRIM(p_transaction_reference), ''), transaction_reference),
      rejection_reason = CASE WHEN p_new_status = 'rejected' THEN TRIM(p_rejection_reason) ELSE rejection_reason END,
      failure_reason = CASE WHEN p_new_status = 'failed' THEN COALESCE(NULLIF(TRIM(p_failure_reason), ''), 'Payout failed') ELSE failure_reason END,
      approved_at = CASE WHEN p_new_status = 'accepted' THEN NOW() ELSE approved_at END,
      approved_by = CASE WHEN p_new_status = 'accepted' THEN p_actor_id ELSE approved_by END,
      paid_at = CASE WHEN p_new_status = 'credited' THEN NOW() ELSE paid_at END,
      paid_by = CASE WHEN p_new_status = 'credited' THEN p_actor_id ELSE paid_by END,
      processed_by = p_actor_id,
      processed_at = CASE WHEN p_new_status IN ('credited', 'rejected', 'failed', 'cancelled') THEN NOW() ELSE processed_at END,
      updated_at = NOW()
  WHERE id = v_w.id
  RETURNING * INTO v_updated;

  -- If moving OUT of failed back to processing -> re-reserve atomically
  IF v_w.status = 'failed' AND p_new_status = 'processing' THEN
    INSERT INTO public.partner_commission_ledger (
      partner_id, withdrawal_id, entry_type, amount, description, source_key, created_by
    ) VALUES (
      v_w.partner_id,
      v_w.id,
      'withdrawal_reserved',
      -v_w.request_amount,
      'Withdrawal payout retry reserved',
      'wd_retry:' || v_w.id::TEXT || ':' || EXTRACT(EPOCH FROM NOW())::BIGINT::TEXT,
      p_actor_id
    );
  END IF;

  -- Release reserved balance idempotently on rejected / failed / cancelled
  IF v_release_balance THEN
    INSERT INTO public.partner_commission_ledger (
      partner_id, withdrawal_id, entry_type, amount, description, source_key, created_by
    ) VALUES (
      v_w.partner_id,
      v_w.id,
      'withdrawal_cancelled',
      v_w.request_amount,
      CASE
        WHEN p_new_status = 'rejected' THEN 'Withdrawal rejected: ' || TRIM(p_rejection_reason)
        WHEN p_new_status = 'failed' THEN 'Withdrawal payout failed and balance restored'
        ELSE 'Withdrawal cancelled and balance restored'
      END,
      'wd_rel:' || v_w.id::TEXT || ':' || p_new_status,
      p_actor_id
    ) ON CONFLICT (source_key) DO NOTHING;
  END IF;

  INSERT INTO public.partner_audit_logs (
    actor_id, partner_id, entity_type, entity_id, action, previous_status, new_status, metadata
  ) VALUES (
    p_actor_id,
    v_w.partner_id,
    'withdrawal',
    v_w.id::TEXT,
    'status_changed',
    v_w.status,
    p_new_status,
    jsonb_build_object(
      'admin_comment', p_admin_comment,
      'transaction_reference', p_transaction_reference,
      'rejection_reason', p_rejection_reason,
      'failure_reason', p_failure_reason
    )
  );

  v_title := CASE p_new_status
    WHEN 'under_review' THEN 'Withdrawal under review'
    WHEN 'accepted' THEN 'Withdrawal approved'
    WHEN 'processing' THEN 'Withdrawal payout processing'
    WHEN 'credited' THEN 'Withdrawal paid!'
    WHEN 'rejected' THEN 'Withdrawal rejected'
    WHEN 'failed' THEN 'Withdrawal payout failed'
    ELSE 'Withdrawal cancelled'
  END;
  v_message := CASE p_new_status
    WHEN 'under_review' THEN FORMAT('Your withdrawal request of ₹%s is now under admin review.', v_w.request_amount)
    WHEN 'accepted' THEN FORMAT('Your withdrawal request of ₹%s was approved and awaits payout processing.', v_w.request_amount)
    WHEN 'processing' THEN FORMAT('Your payout of ₹%s is currently being processed.', v_w.request_amount)
    WHEN 'credited' THEN FORMAT('Your payout of ₹%s has been paid. Ref: %s', v_w.request_amount, TRIM(p_transaction_reference))
    WHEN 'rejected' THEN FORMAT('Your withdrawal request of ₹%s was rejected (%s). Funds returned to available balance.', v_w.request_amount, TRIM(p_rejection_reason))
    WHEN 'failed' THEN FORMAT('Payout of ₹%s failed. Funds have been restored to your available balance.', v_w.request_amount)
    ELSE FORMAT('Your withdrawal request of ₹%s was cancelled and funds restored.', v_w.request_amount)
  END;

  INSERT INTO public.partner_notifications (
    partner_id, transaction_id, event_type, title, message, dedupe_key
  ) VALUES (
    v_w.partner_id,
    v_w.id::TEXT,
    'withdrawal_' || p_new_status,
    v_title,
    v_message,
    'wd_ntf:' || v_w.id::TEXT || ':' || p_new_status
  ) ON CONFLICT (dedupe_key) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'withdrawal', to_jsonb(v_updated));
END;
$$;

REVOKE ALL ON FUNCTION public.admin_transition_partner_withdrawal(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_transition_partner_withdrawal(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
