-- =====================================================================
-- MGK GOLD COVERING — Delhivery B2C Logistics, Shipments, NDR, RTO & COD Reconciliation
-- =====================================================================
-- Migration: database/migrations/delhivery_logistics.sql
-- Status: READY FOR REVIEW (additive, idempotent — do NOT run blindly in prod)
--
-- Monetary convention: EXACT INTEGER PAISE (*_paise BIGINT) for all financial amounts.
-- Never use floating-point arithmetic for COD collection, remittance, or bank settlement.
--
-- Financial separation principle:
--   Delivered != COD Collected != Remitted != Bank Credited.
--
-- Security:
--   All tables have Row Level Security (RLS) enabled with NO anon/customer policies.
--   Access is strictly via server-side service_role in apps/admin-backend.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- 1. SHIPPING PROVIDERS
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_providers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code TEXT NOT NULL UNIQUE CHECK (code IN ('delhivery')),
  name TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'staging' CHECK (environment IN ('staging', 'production')),
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  auto_pickup_enabled BOOLEAN NOT NULL DEFAULT false,
  scan_webhook_active BOOLEAN NOT NULL DEFAULT false,
  document_webhook_active BOOLEAN NOT NULL DEFAULT false,
  rvp_qc_enabled BOOLEAN NOT NULL DEFAULT false,
  default_shipping_mode TEXT NOT NULL DEFAULT 'Surface' CHECK (default_shipping_mode IN ('Surface', 'Express')),
  default_package_weight_grams INTEGER NOT NULL DEFAULT 250 CHECK (default_package_weight_grams > 0),
  default_length_cm NUMERIC(8,2) NOT NULL DEFAULT 15 CHECK (default_length_cm > 0),
  default_breadth_cm NUMERIC(8,2) NOT NULL DEFAULT 12 CHECK (default_breadth_cm > 0),
  default_height_cm NUMERIC(8,2) NOT NULL DEFAULT 6 CHECK (default_height_cm > 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.shipping_providers (code, name, environment, is_enabled)
VALUES ('delhivery', 'Delhivery B2C', 'staging', false)
ON CONFLICT (code) DO NOTHING;

-- ============================================
-- 2. SHIPPING WAREHOUSES (PICKUP LOCATIONS)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_warehouses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_code TEXT NOT NULL DEFAULT 'delhivery' REFERENCES public.shipping_providers(code),
  -- Must match registered Delhivery warehouse name EXACTLY (case & spaces)
  warehouse_name TEXT NOT NULL UNIQUE,
  contact_person TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  address_line_1 TEXT NOT NULL,
  address_line_2 TEXT,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  pincode TEXT NOT NULL CHECK (pincode ~ '^[0-9]{6}$'),
  country TEXT NOT NULL DEFAULT 'India',
  return_address TEXT,
  return_city TEXT,
  return_state TEXT,
  return_pincode TEXT CHECK (return_pincode IS NULL OR return_pincode ~ '^[0-9]{6}$'),
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  synced_with_provider BOOLEAN NOT NULL DEFAULT false,
  last_synced_at TIMESTAMPTZ,
  provider_response JSONB,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_shipping_warehouses_single_default
  ON public.shipping_warehouses (provider_code)
  WHERE is_default = true AND is_active = true;

-- ============================================
-- 3. SERVICEABILITY & RATE QUOTE CACHE
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_rate_quotes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_code TEXT NOT NULL DEFAULT 'delhivery',
  quote_type TEXT NOT NULL CHECK (quote_type IN ('serviceability', 'tat', 'rate')),
  origin_pincode TEXT,
  destination_pincode TEXT NOT NULL,
  shipping_mode TEXT,
  payment_mode TEXT,
  chargeable_weight_grams INTEGER,
  prepaid_serviceable BOOLEAN,
  cod_serviceable BOOLEAN,
  reverse_pickup_serviceable BOOLEAN,
  embargoed BOOLEAN NOT NULL DEFAULT false,
  estimated_tat_days INTEGER,
  estimated_cost_paise BIGINT CHECK (estimated_cost_paise IS NULL OR estimated_cost_paise >= 0),
  request_payload JSONB,
  response_payload JSONB,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_rate_quotes_lookup
  ON public.shipping_rate_quotes (provider_code, quote_type, destination_pincode, expires_at DESC);

-- ============================================
-- 4. PREFETCHED WAYBILLS POOL (FOR MPS / OPTIONAL)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_waybills (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_code TEXT NOT NULL DEFAULT 'delhivery',
  awb TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'used', 'cancelled')),
  reserved_for_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  environment TEXT NOT NULL DEFAULT 'staging' CHECK (environment IN ('staging', 'production')),
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_shipping_waybills_available
  ON public.shipping_waybills (provider_code, status, environment);

-- ============================================
-- 5. PICKUP REQUESTS (BATCHED)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_pickup_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_code TEXT NOT NULL DEFAULT 'delhivery',
  warehouse_id UUID REFERENCES public.shipping_warehouses(id) ON DELETE SET NULL,
  pickup_location_name TEXT NOT NULL,
  pickup_date DATE NOT NULL,
  pickup_time TEXT NOT NULL,
  expected_package_count INTEGER NOT NULL CHECK (expected_package_count > 0),
  provider_pickup_id TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'picked_up', 'failed', 'cancelled')),
  request_payload JSONB,
  provider_response JSONB,
  error_message TEXT,
  idempotency_key TEXT UNIQUE,
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_pickup_requests_date
  ON public.shipping_pickup_requests (pickup_location_name, pickup_date, status);

-- ============================================
-- 6. SHIPMENTS (ONE ROW PER SHIPMENT; ORDER REQUIRES EXPLICIT ADMIN APPROVAL)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_shipments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  provider_code TEXT NOT NULL DEFAULT 'delhivery' REFERENCES public.shipping_providers(code),
  environment TEXT NOT NULL DEFAULT 'staging' CHECK (environment IN ('staging', 'production')),
  warehouse_id UUID REFERENCES public.shipping_warehouses(id) ON DELETE SET NULL,
  pickup_request_id UUID REFERENCES public.shipping_pickup_requests(id) ON DELETE SET NULL,
  pickup_location_name TEXT NOT NULL,

  -- Unique client-side manifest reference & idempotency key (prevents duplicate shipments)
  client_order_ref TEXT NOT NULL UNIQUE,
  idempotency_key TEXT UNIQUE,

  -- Provider waybill / AWB (nullable only while uncertain/pending reconciliation)
  awb TEXT UNIQUE,
  is_mps BOOLEAN NOT NULL DEFAULT false,
  master_awb TEXT,
  shipment_direction TEXT NOT NULL DEFAULT 'forward' CHECK (shipment_direction IN ('forward', 'reverse', 'replacement')),
  payment_mode TEXT NOT NULL CHECK (payment_mode IN ('Prepaid', 'COD', 'Pickup', 'REPL')),
  shipping_mode TEXT NOT NULL DEFAULT 'Surface' CHECK (shipping_mode IN ('Surface', 'Express')),

  -- Normalized internal status (strictly independent of provider labels)
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN (
    'PENDING_RECONCILIATION',
    'CREATED',
    'MANIFESTED',
    'PICKUP_PENDING',
    'PICKED_UP',
    'NOT_PICKED',
    'IN_TRANSIT',
    'AT_DESTINATION_HUB',
    'OUT_FOR_DELIVERY',
    'DELIVERY_ATTEMPTED',
    'DELIVERED',
    'RTO_INITIATED',
    'RTO_IN_TRANSIT',
    'RTO_DELIVERED',
    'CANCELLED',
    'LOST',
    'EXCEPTION'
  )),
  -- Raw provider status details preserved untouched
  provider_status TEXT,
  provider_status_type TEXT,
  provider_nsl_code TEXT,
  provider_last_location TEXT,
  provider_last_instructions TEXT,
  provider_last_scan_at TIMESTAMPTZ,

  -- Packed parcel metrics (STRICTLY SEPARATE from products.net_quantity)
  actual_weight_grams INTEGER NOT NULL CHECK (actual_weight_grams > 0),
  length_cm NUMERIC(8,2) NOT NULL CHECK (length_cm > 0),
  breadth_cm NUMERIC(8,2) NOT NULL CHECK (breadth_cm > 0),
  height_cm NUMERIC(8,2) NOT NULL CHECK (height_cm > 0),
  chargeable_weight_grams INTEGER CHECK (chargeable_weight_grams IS NULL OR chargeable_weight_grams > 0),
  package_count INTEGER NOT NULL DEFAULT 1 CHECK (package_count > 0),

  -- Exact monetary fields in paise
  declared_value_paise BIGINT NOT NULL CHECK (declared_value_paise >= 0),
  cod_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (cod_amount_paise >= 0),
  customer_shipping_paise BIGINT NOT NULL DEFAULT 0 CHECK (customer_shipping_paise >= 0),
  estimated_courier_cost_paise BIGINT CHECK (estimated_courier_cost_paise IS NULL OR estimated_courier_cost_paise >= 0),
  actual_courier_cost_paise BIGINT CHECK (actual_courier_cost_paise IS NULL OR actual_courier_cost_paise >= 0),
  rto_charge_paise BIGINT NOT NULL DEFAULT 0 CHECK (rto_charge_paise >= 0),
  reverse_charge_paise BIGINT NOT NULL DEFAULT 0 CHECK (reverse_charge_paise >= 0),

  -- Compliance & label
  ewaybill_number TEXT,
  hsn_code TEXT,
  label_url TEXT,
  tracking_url TEXT,
  estimated_delivery_date DATE,

  -- Snapshots & reconciliation
  product_description TEXT NOT NULL,
  seller_invoice_number TEXT,
  shipping_address_snapshot JSONB NOT NULL,
  manifest_request_payload JSONB,
  manifest_response_payload JSONB,
  last_error TEXT,

  -- Lifecycle timestamps
  manifested_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  rto_initiated_at TIMESTAMPTZ,
  rto_delivered_at TIMESTAMPTZ,
  rto_received_by_warehouse_at TIMESTAMPTZ,
  rto_inspection_status TEXT CHECK (rto_inspection_status IS NULL OR rto_inspection_status IN ('pending', 'passed_restocked', 'damaged_no_restock')),
  cancelled_at TIMESTAMPTZ,
  cancellation_response JSONB,

  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_shipments_order ON public.shipping_shipments (order_id);
CREATE INDEX IF NOT EXISTS idx_shipping_shipments_status ON public.shipping_shipments (status);
CREATE INDEX IF NOT EXISTS idx_shipping_shipments_awb ON public.shipping_shipments (awb) WHERE awb IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shipping_shipments_pickup ON public.shipping_shipments (pickup_request_id) WHERE pickup_request_id IS NOT NULL;

-- ============================================
-- 7. SHIPMENT PACKAGES (BOX-LEVEL FOR SINGLE OR MPS)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_packages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shipment_id UUID NOT NULL REFERENCES public.shipping_shipments(id) ON DELETE CASCADE,
  awb TEXT UNIQUE,
  is_master BOOLEAN NOT NULL DEFAULT false,
  box_number INTEGER NOT NULL DEFAULT 1 CHECK (box_number > 0),
  weight_grams INTEGER NOT NULL CHECK (weight_grams > 0),
  length_cm NUMERIC(8,2) NOT NULL CHECK (length_cm > 0),
  breadth_cm NUMERIC(8,2) NOT NULL CHECK (breadth_cm > 0),
  height_cm NUMERIC(8,2) NOT NULL CHECK (height_cm > 0),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_packages_shipment ON public.shipping_packages (shipment_id);

-- ============================================
-- 8. SHIPMENT TRACKING EVENTS (DEDUPLICATED HISTORY)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_shipment_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shipment_id UUID NOT NULL REFERENCES public.shipping_shipments(id) ON DELETE CASCADE,
  awb TEXT NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  normalized_status TEXT NOT NULL,
  provider_status TEXT,
  provider_status_type TEXT,
  nsl_code TEXT,
  location TEXT,
  instructions TEXT,
  source TEXT NOT NULL CHECK (source IN ('manifest', 'webhook_scan', 'tracking_poll', 'admin_action', 'ndr')),
  occurred_at TIMESTAMPTZ NOT NULL,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_events_shipment ON public.shipping_shipment_events (shipment_id, occurred_at DESC);

-- ============================================
-- 9. RAW WEBHOOK ARCHIVE (DEDUPE + RETRY / REPROCESS)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_webhook_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_code TEXT NOT NULL DEFAULT 'delhivery',
  webhook_type TEXT NOT NULL CHECK (webhook_type IN ('scan', 'document')),
  dedupe_key TEXT NOT NULL UNIQUE,
  awb TEXT,
  auth_valid BOOLEAN NOT NULL DEFAULT true,
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  headers JSONB,
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_shipping_webhooks_status ON public.shipping_webhook_events (processing_status, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_shipping_webhooks_awb ON public.shipping_webhook_events (awb) WHERE awb IS NOT NULL;

-- ============================================
-- 10. NDR (NON-DELIVERY REPORT) RECORDS
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_ndr_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shipment_id UUID NOT NULL REFERENCES public.shipping_shipments(id) ON DELETE CASCADE,
  awb TEXT NOT NULL,
  nsl_code TEXT,
  failure_reason TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 1,
  action_requested TEXT CHECK (action_requested IS NULL OR action_requested IN ('RE-ATTEMPT', 'PICKUP_RESCHEDULE')),
  eligible_actions TEXT[] NOT NULL DEFAULT '{}',
  -- Async UPL status from Delhivery
  upl_id TEXT,
  upl_status TEXT CHECK (upl_status IS NULL OR upl_status IN ('submitted', 'processing', 'success', 'failed')),
  upl_response JSONB,
  request_payload JSONB,
  provider_response JSONB,
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_ndr_shipment ON public.shipping_ndr_records (shipment_id, created_at DESC);

-- ============================================
-- 11. RETURNS (RVP / RVP QC 3.0 / REPLACEMENT)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_returns (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  original_shipment_id UUID REFERENCES public.shipping_shipments(id) ON DELETE SET NULL,
  reverse_shipment_id UUID REFERENCES public.shipping_shipments(id) ON DELETE SET NULL,
  replacement_shipment_id UUID REFERENCES public.shipping_shipments(id) ON DELETE SET NULL,
  return_type TEXT NOT NULL CHECK (return_type IN ('refund_rvp', 'replacement', 'rto')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested', 'approved', 'rejected', 'pickup_scheduled',
    'in_transit', 'received', 'inspection_pending', 'inspection_passed',
    'inspection_failed', 'refund_initiated', 'replacement_created', 'closed'
  )),
  qc_enabled BOOLEAN NOT NULL DEFAULT false,
  qc_questions JSONB,
  qc_results JSONB,
  inspection_notes TEXT,
  restocked BOOLEAN NOT NULL DEFAULT false,
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  inspected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_returns_order ON public.shipping_returns (order_id);

-- ============================================
-- 12. SHIPPING DOCUMENTS (LABELS, EPOD, SIGNATURE, RVP QC IMAGES)
-- ============================================
CREATE TABLE IF NOT EXISTS public.shipping_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shipment_id UUID NOT NULL REFERENCES public.shipping_shipments(id) ON DELETE CASCADE,
  awb TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('LABEL', 'SIGNATURE_URL', 'RVP_QC_IMAGE', 'EPOD', 'SELLER_RETURN_IMAGE', 'OTHER')),
  source_url TEXT,
  storage_path TEXT,
  content_type TEXT,
  provider_response JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_documents_shipment ON public.shipping_documents (shipment_id, doc_type);

-- ============================================
-- 13. COD COLLECTIONS (STRICTLY SEPARATE FROM DELIVERY & BANK CREDIT)
-- ============================================
CREATE TABLE IF NOT EXISTS public.cod_collections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  shipment_id UUID NOT NULL UNIQUE REFERENCES public.shipping_shipments(id) ON DELETE RESTRICT,
  awb TEXT,
  financial_state TEXT NOT NULL DEFAULT 'COD_EXPECTED' CHECK (financial_state IN (
    'COD_EXPECTED',
    'COLLECTION_PENDING',
    'COLLECTION_REPORTED',
    'COLLECTION_CONFIRMED',
    'REMITTANCE_PENDING',
    'REMITTANCE_PROCESSING',
    'REMITTED',
    'BANK_CREDIT_PENDING',
    'BANK_CREDIT_VERIFIED',
    'DISCREPANCY',
    'SETTLEMENT_FAILED',
    'UNDER_REVIEW'
  )),
  expected_amount_paise BIGINT NOT NULL CHECK (expected_amount_paise >= 0),
  reported_collected_paise BIGINT CHECK (reported_collected_paise IS NULL OR reported_collected_paise >= 0),
  confirmed_collected_paise BIGINT CHECK (confirmed_collected_paise IS NULL OR confirmed_collected_paise >= 0),
  courier_deductions_paise BIGINT NOT NULL DEFAULT 0 CHECK (courier_deductions_paise >= 0),
  net_settled_paise BIGINT CHECK (net_settled_paise IS NULL OR net_settled_paise >= 0),
  discrepancy_paise BIGINT NOT NULL DEFAULT 0,
  remittance_batch_id TEXT,
  remittance_reference TEXT,
  bank_transaction_reference TEXT,
  settlement_date DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cod_collections_state ON public.cod_collections (financial_state);
CREATE INDEX IF NOT EXISTS idx_cod_collections_order ON public.cod_collections (order_id);
CREATE INDEX IF NOT EXISTS idx_cod_collections_awb ON public.cod_collections (awb) WHERE awb IS NOT NULL;

-- ============================================
-- 14. COD REMITTANCE BATCHES (CSV IMPORT / REPORT)
-- ============================================
CREATE TABLE IF NOT EXISTS public.cod_remittances (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_code TEXT NOT NULL DEFAULT 'delhivery',
  remittance_reference TEXT NOT NULL UNIQUE,
  import_file_hash TEXT UNIQUE,
  remittance_date DATE,
  gross_amount_paise BIGINT NOT NULL DEFAULT 0,
  deductions_paise BIGINT NOT NULL DEFAULT 0,
  net_amount_paise BIGINT NOT NULL DEFAULT 0,
  item_count INTEGER NOT NULL DEFAULT 0,
  bank_credit_status TEXT NOT NULL DEFAULT 'BANK_CREDIT_PENDING' CHECK (bank_credit_status IN (
    'REMITTANCE_PENDING', 'REMITTANCE_PROCESSING', 'REMITTED', 'BANK_CREDIT_PENDING', 'BANK_CREDIT_VERIFIED', 'DISCREPANCY', 'SETTLEMENT_FAILED', 'UNDER_REVIEW'
  )),
  bank_transaction_reference TEXT,
  bank_credited_at TIMESTAMPTZ,
  bank_credited_amount_paise BIGINT,
  supporting_doc_url TEXT,
  imported_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cod_remittance_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  remittance_id UUID NOT NULL REFERENCES public.cod_remittances(id) ON DELETE RESTRICT,
  cod_collection_id UUID REFERENCES public.cod_collections(id) ON DELETE SET NULL,
  awb TEXT NOT NULL,
  order_number TEXT,
  expected_amount_paise BIGINT,
  collected_amount_paise BIGINT NOT NULL DEFAULT 0,
  deduction_amount_paise BIGINT NOT NULL DEFAULT 0,
  net_amount_paise BIGINT NOT NULL DEFAULT 0,
  match_status TEXT NOT NULL DEFAULT 'unmatched' CHECK (match_status IN ('matched', 'mismatch', 'unmatched', 'duplicate')),
  discrepancy_reason TEXT,
  raw_row JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (remittance_id, awb)
);

-- ============================================
-- 15. APPEND-ONLY COD RECONCILIATION & SHIPPING AUDIT LOGS
-- ============================================
CREATE TABLE IF NOT EXISTS public.cod_reconciliation_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  cod_collection_id UUID REFERENCES public.cod_collections(id) ON DELETE RESTRICT,
  remittance_id UUID REFERENCES public.cod_remittances(id) ON DELETE RESTRICT,
  previous_state TEXT,
  new_state TEXT NOT NULL,
  previous_amount_paise BIGINT,
  new_amount_paise BIGINT,
  reason TEXT NOT NULL,
  bank_reference TEXT,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.shipping_audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entity_type TEXT NOT NULL,
  entity_id UUID,
  action TEXT NOT NULL,
  previous_values JSONB,
  new_values JSONB,
  reason TEXT,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_audit_entity ON public.shipping_audit_logs (entity_type, entity_id, created_at DESC);

-- Prevent accidental deletion of financial reconciliation records
CREATE OR REPLACE FUNCTION public.prevent_financial_delete()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Financial history records cannot be deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_no_delete_cod_reconciliation ON public.cod_reconciliation_records;
CREATE TRIGGER trg_no_delete_cod_reconciliation
  BEFORE DELETE ON public.cod_reconciliation_records
  FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_delete();

DROP TRIGGER IF EXISTS trg_no_delete_cod_remittances ON public.cod_remittances;
CREATE TRIGGER trg_no_delete_cod_remittances
  BEFORE DELETE ON public.cod_remittances
  FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_delete();

-- updated_at triggers (reuses public.update_updated_at() from schema.sql)
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'shipping_providers',
    'shipping_warehouses',
    'shipping_pickup_requests',
    'shipping_shipments',
    'shipping_ndr_records',
    'shipping_returns',
    'cod_collections',
    'cod_remittances'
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

-- Strict RLS: internal tables only — zero anon/authenticated policies
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'shipping_providers',
    'shipping_warehouses',
    'shipping_rate_quotes',
    'shipping_waybills',
    'shipping_pickup_requests',
    'shipping_shipments',
    'shipping_packages',
    'shipping_shipment_events',
    'shipping_webhook_events',
    'shipping_ndr_records',
    'shipping_returns',
    'shipping_documents',
    'cod_collections',
    'cod_remittances',
    'cod_remittance_items',
    'cod_reconciliation_records',
    'shipping_audit_logs'
  ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
  END LOOP;
END;
$$;
