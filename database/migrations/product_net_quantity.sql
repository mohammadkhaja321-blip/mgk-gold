-- =====================================================================
-- MGK GOLD COVERING — Admin-Only Product Net Quantity
-- =====================================================================
-- Migration: database/migrations/product_net_quantity.sql
-- Status: READY FOR REVIEW (additive, idempotent — do NOT run blindly in prod)
--
-- IMPORTANT BUSINESS SEPARATION:
--   1. products.net_quantity / net_quantity_unit  -> INTERNAL ADMIN ONLY (never returned to customer APIs)
--   2. products.weight                            -> Customer-facing jewellery display spec (optional text)
--   3. products.stock_quantity                    -> Inventory sellable units
--   4. shipping_shipments.actual_weight_grams     -> Packed parcel weight for courier billing (with L x B x H)
-- =====================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS net_quantity NUMERIC(12,3);

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS net_quantity_unit TEXT;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS net_quantity_unit_custom TEXT;

-- Safe non-negative & unit constraints (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_net_quantity_non_negative'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_net_quantity_non_negative
      CHECK (net_quantity IS NULL OR net_quantity >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_net_quantity_unit_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_net_quantity_unit_check
      CHECK (
        net_quantity_unit IS NULL
        OR net_quantity_unit IN ('g', 'kg', 'pcs', 'pair', 'set', 'ml', 'L', 'other')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_net_quantity_custom_unit_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_net_quantity_custom_unit_check
      CHECK (
        net_quantity_unit <> 'other'
        OR (net_quantity_unit_custom IS NOT NULL AND length(trim(net_quantity_unit_custom)) > 0)
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_products_net_quantity_unit
  ON public.products (net_quantity_unit)
  WHERE net_quantity_unit IS NOT NULL;

COMMENT ON COLUMN public.products.net_quantity IS
  'ADMIN-ONLY internal net quantity value (grams/pieces/set/etc.). Must NEVER be exposed on customer APIs or storefront UI. Distinct from stock_quantity and packed shipping weight.';

COMMENT ON COLUMN public.products.net_quantity_unit IS
  'ADMIN-ONLY unit for net_quantity: g, kg, pcs, pair, set, ml, L, or other.';

COMMENT ON COLUMN public.products.net_quantity_unit_custom IS
  'ADMIN-ONLY custom unit label when net_quantity_unit = other.';
