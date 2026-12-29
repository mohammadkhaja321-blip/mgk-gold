-- ============================================
-- MIGRATION: Add media_type to product_images
-- ============================================
-- Run this in your Supabase SQL Editor

ALTER TABLE product_images
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'image'
  CHECK (media_type IN ('image', 'video'));

COMMENT ON COLUMN product_images.media_type IS 'Type of media: image or video';

