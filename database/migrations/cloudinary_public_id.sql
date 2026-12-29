-- ============================================
-- MIGRATION: Add Cloudinary public_id tracking
-- Safe to re-run (idempotent, non-destructive)
-- ============================================
-- Run this in your Supabase SQL Editor.

ALTER TABLE public.product_images
  ADD COLUMN IF NOT EXISTS public_id TEXT;

CREATE INDEX IF NOT EXISTS idx_product_images_public_id
  ON public.product_images(public_id)
  WHERE public_id IS NOT NULL;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS cloudinary_public_id TEXT;

CREATE INDEX IF NOT EXISTS idx_products_cloudinary_public_id
  ON public.products(cloudinary_public_id)
  WHERE cloudinary_public_id IS NOT NULL;

COMMENT ON COLUMN public.product_images.public_id IS 'Cloudinary public_id used for safe asset lifecycle management';
COMMENT ON COLUMN public.products.cloudinary_public_id IS 'Cloudinary public_id of the primary product image';
