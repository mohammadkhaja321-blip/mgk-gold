-- ============================================
-- Fix missing unique constraints for cart RPC functions
-- Run in Supabase SQL Editor
-- ============================================

-- The add_customer_cart_item and set_customer_cart_item_quantity
-- functions use ON CONFLICT which requires unique constraints.

-- 1. Add UNIQUE constraint on carts.user_id (if missing)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.carts'::regclass
      AND contype = 'u'
      AND array_length(conkey, 1) = 1
      AND conkey[1] = (
        SELECT attnum FROM pg_attribute
        WHERE attrelid = 'public.carts'::regclass AND attname = 'user_id'
      )
  ) THEN
    ALTER TABLE public.carts ADD CONSTRAINT carts_user_id_key UNIQUE (user_id);
    RAISE NOTICE 'Added UNIQUE constraint on carts.user_id';
  ELSE
    RAISE NOTICE 'UNIQUE constraint on carts.user_id already exists';
  END IF;
END $$;

-- 2. Add UNIQUE constraint on cart_items(cart_id, product_id) (if missing)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.cart_items'::regclass
      AND contype = 'u'
      AND conkey @> ARRAY[
        (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.cart_items'::regclass AND attname = 'cart_id'),
        (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.cart_items'::regclass AND attname = 'product_id')
      ]
  ) THEN
    ALTER TABLE public.cart_items ADD CONSTRAINT cart_items_cart_id_product_id_key UNIQUE (cart_id, product_id);
    RAISE NOTICE 'Added UNIQUE constraint on cart_items(cart_id, product_id)';
  ELSE
    RAISE NOTICE 'UNIQUE constraint on cart_items(cart_id, product_id) already exists';
  END IF;
END $$;

-- 3. Also ensure wishlists.user_id has UNIQUE (needed by toggle_customer_wishlist)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.wishlists'::regclass
      AND contype = 'u'
      AND array_length(conkey, 1) = 1
      AND conkey[1] = (
        SELECT attnum FROM pg_attribute
        WHERE attrelid = 'public.wishlists'::regclass AND attname = 'user_id'
      )
  ) THEN
    ALTER TABLE public.wishlists ADD CONSTRAINT wishlists_user_id_key UNIQUE (user_id);
    RAISE NOTICE 'Added UNIQUE constraint on wishlists.user_id';
  ELSE
    RAISE NOTICE 'UNIQUE constraint on wishlists.user_id already exists';
  END IF;
END $$;

-- 4. Also ensure wishlist_items(wishlist_id, product_id) has UNIQUE
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.wishlist_items'::regclass
      AND contype = 'u'
      AND conkey @> ARRAY[
        (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.wishlist_items'::regclass AND attname = 'wishlist_id'),
        (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.wishlist_items'::regclass AND attname = 'product_id')
      ]
  ) THEN
    ALTER TABLE public.wishlist_items ADD CONSTRAINT wishlist_items_wishlist_id_product_id_key UNIQUE (wishlist_id, product_id);
    RAISE NOTICE 'Added UNIQUE constraint on wishlist_items(wishlist_id, product_id)';
  ELSE
    RAISE NOTICE 'UNIQUE constraint on wishlist_items(wishlist_id, product_id) already exists';
  END IF;
END $$;
