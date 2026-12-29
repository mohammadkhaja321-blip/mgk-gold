-- ============================================
-- MGK GOLD COVERING — Demo Seed Data
-- Run AFTER schema.sql + rls.sql
-- Safe to re-run: uses ON CONFLICT where possible
-- ============================================

INSERT INTO categories (name, slug, description, image_url, sort_order, is_active)
VALUES
  ('Bangles', 'bangles', 'Elegant gold covering bangles', 'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80', 1, true),
  ('Necklaces', 'necklaces', 'Stunning necklace collections', 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80', 2, true),
  ('Earrings', 'earrings', 'Beautiful earring designs', 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=600&q=80', 3, true),
  ('Rings', 'rings', 'Exquisite ring collection', 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=600&q=80', 4, true),
  ('Temple jewellery', 'temple-jewellery', 'Traditional temple designs', 'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?w=600&q=80', 5, true),
  ('Chains', 'chains', 'Gold covering chains', 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80', 6, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  image_url = EXCLUDED.image_url,
  sort_order = EXCLUDED.sort_order,
  is_active = true;

INSERT INTO products (
  category_id, name, slug, sku, description, short_description,
  price, original_price, discount_percentage, material, weight, dimensions, finish,
  stock_quantity, low_stock_threshold, rating, review_count,
  is_featured, is_bestseller, is_new_arrival, is_festival_special, is_active, cloudinary_image
)
SELECT
  c.id,
  v.name, v.slug, v.sku, v.description, v.short_description,
  v.price, v.original_price, v.discount_percentage, v.material, v.weight, v.dimensions, v.finish,
  v.stock_quantity, v.low_stock_threshold, v.rating, v.review_count,
  v.is_featured, v.is_bestseller, v.is_new_arrival, v.is_festival_special, true, v.image
FROM (
  VALUES
    ('bangles', 'Royal Antique Gold Bangle Set', 'royal-antique-gold-bangle-set', 'MGK001',
     'Exquisite antique finish gold covering bangle set', 'Set of 4 bangles',
     1299::numeric, 1999::numeric, 35::numeric, 'Gold Covering', '45g', '2.6 inches', 'Antique Matte',
     25, 5, 4.5::numeric, 128, true, true, false, false,
     'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80'),
    ('necklaces', 'Lakshmi Temple Necklace Set', 'lakshmi-temple-necklace-set', 'MGK002',
     'Traditional temple necklace with Lakshmi pendant', 'Necklace + Earrings',
     2499::numeric, 3499::numeric, 29::numeric, 'Gold Covering', '85g', '18 inches', 'High Polish',
     15, 3, 4.8::numeric, 96, true, false, true, true,
     'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80'),
    ('earrings', 'Diamond Cut Jhumka Earrings', 'diamond-cut-jhumka-earrings', 'MGK003',
     'Stunning diamond cut jhumka style earrings', 'Pair of earrings',
     899::numeric, 1299::numeric, 31::numeric, 'Gold Covering', '18g', '3cm drop', 'Diamond Cut',
     40, 10, 4.6::numeric, 203, true, true, false, false,
     'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?w=600&q=80'),
    ('rings', 'Stone Studded Cocktail Ring', 'stone-studded-cocktail-ring', 'MGK004',
     'Elegant stone studded cocktail ring', 'Adjustable ring',
     599::numeric, 899::numeric, 33::numeric, 'Gold Covering', '8g', 'Adjustable', 'Rose Gold',
     55, 10, 4.3::numeric, 78, true, false, true, false,
     'https://images.unsplash.com/photo-1605100804763-247f67b3557e?w=600&q=80'),
    ('temple-jewellery', 'Bridal Temple Hair Brooch', 'bridal-temple-hair-brooch', 'MGK005',
     'Traditional bridal temple hair accessory', 'Hair brooch',
     1799::numeric, 2499::numeric, 28::numeric, 'Gold Covering', '35g', '5 inches', 'Temple Gold',
     10, 3, 4.9::numeric, 45, false, true, false, true,
     'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?w=600&q=80'),
    ('chains', 'Italian Design Gold Chain', 'italian-design-gold-chain', 'MGK006',
     'Sleek Italian design gold covering chain', '22 inch chain',
     1099::numeric, 1599::numeric, 31::numeric, 'Gold Covering', '28g', '22 inches', 'High Polish',
     30, 5, 4.4::numeric, 156, false, false, true, false,
     'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80'),
    ('necklaces', 'Peacock Design Choker Set', 'peacock-design-choker-set', 'MGK007',
     'Beautiful peacock design choker necklace set', 'Choker + Earrings',
     1899::numeric, 2799::numeric, 32::numeric, 'Gold Covering', '65g', '14 inches', 'Antique Gold',
     18, 5, 4.7::numeric, 89, true, true, false, false,
     'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=600&q=80'),
    ('bangles', 'Kada Bangle Gold Covering', 'kada-bangle-gold-covering', 'MGK008',
     'Heavy kada style gold covering bangle', 'Single bangle',
     799::numeric, 1199::numeric, 33::numeric, 'Gold Covering', '32g', '2.8 inches', 'Matte Gold',
     45, 10, 4.2::numeric, 67, false, false, true, false,
     'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80')
) AS v(
  category_slug, name, slug, sku, description, short_description,
  price, original_price, discount_percentage, material, weight, dimensions, finish,
  stock_quantity, low_stock_threshold, rating, review_count,
  is_featured, is_bestseller, is_new_arrival, is_festival_special, image
)
JOIN categories c ON c.slug = v.category_slug
ON CONFLICT (sku) DO UPDATE SET
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  stock_quantity = EXCLUDED.stock_quantity,
  is_active = true,
  cloudinary_image = EXCLUDED.cloudinary_image;

-- Collections
INSERT INTO collections (name, slug, description, image_url, sort_order, is_active)
VALUES
  ('Bridal Essentials', 'bridal-essentials', 'Temple sets, harams, and statement pieces for the big day',
   'https://images.unsplash.com/photo-1601121141461-9d6647bca1ed?w=800&q=80', 1, true),
  ('Everyday Gold', 'everyday-gold', 'Lightweight chains, studs, and daily-wear elegance',
   'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=800&q=80', 2, true),
  ('Festival Specials', 'festival-specials', 'Bright festive looks for every celebration',
   'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=800&q=80', 3, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  image_url = EXCLUDED.image_url,
  is_active = true;

-- Link sample products into collections
INSERT INTO collection_products (collection_id, product_id, sort_order)
SELECT col.id, p.id, v.sort_order
FROM (VALUES
  ('bridal-essentials', 'MGK002', 1),
  ('bridal-essentials', 'MGK005', 2),
  ('bridal-essentials', 'MGK007', 3),
  ('everyday-gold', 'MGK006', 1),
  ('everyday-gold', 'MGK004', 2),
  ('everyday-gold', 'MGK008', 3),
  ('festival-specials', 'MGK001', 1),
  ('festival-specials', 'MGK003', 2),
  ('festival-specials', 'MGK002', 3)
) AS v(collection_slug, sku, sort_order)
JOIN collections col ON col.slug = v.collection_slug
JOIN products p ON p.sku = v.sku
ON CONFLICT (collection_id, product_id) DO UPDATE SET sort_order = EXCLUDED.sort_order;

-- Promote an admin (run after creating the Auth user in Supabase):
-- UPDATE profiles SET role = 'admin' WHERE email = 'your-admin@email.com';
