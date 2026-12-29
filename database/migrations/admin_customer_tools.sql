-- MGK Admin: customer data tools (storage + safe inspection)
-- Run in Supabase SQL Editor (service role / dashboard).

-- ─────────────────────────────────────────────
-- Overview: database + public table sizes
-- ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_storage_overview()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin', 'manager')
  ) AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  SELECT jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'database_pretty', pg_size_pretty(pg_database_size(current_database())),
    -- Free-tier style soft limit (informational; actual plan may differ)
    'plan_limit_bytes', 536870912,
    'plan_limit_pretty', '512 MB',
    'tables', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'table', c.relname,
          'total_bytes', pg_total_relation_size(c.oid),
          'total_pretty', pg_size_pretty(pg_total_relation_size(c.oid)),
          'table_bytes', pg_relation_size(c.oid),
          'indexes_bytes', pg_indexes_size(c.oid),
          'estimated_rows', GREATEST(c.reltuples::bigint, 0)
        )
        ORDER BY pg_total_relation_size(c.oid) DESC
      )
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
    ), '[]'::jsonb)
  )
  INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_storage_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_storage_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_storage_overview() TO service_role;

-- ─────────────────────────────────────────────
-- Per-user footprint (row counts + approx bytes)
-- ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_user_storage_breakdown(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result jsonb;
  addr_bytes bigint := 0;
  cart_bytes bigint := 0;
  cart_item_bytes bigint := 0;
  wish_bytes bigint := 0;
  wish_item_bytes bigint := 0;
  order_bytes bigint := 0;
  order_item_bytes bigint := 0;
  review_bytes bigint := 0;
  profile_bytes bigint := 0;
  inv_bytes bigint := 0;
  addr_n int := 0;
  cart_n int := 0;
  cart_item_n int := 0;
  wish_n int := 0;
  wish_item_n int := 0;
  order_n int := 0;
  order_item_n int := 0;
  review_n int := 0;
  inv_n int := 0;
  cart_id uuid;
  wish_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin', 'manager')
  ) AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  SELECT COALESCE(sum(pg_column_size(p.*)), 0)
  INTO profile_bytes
  FROM public.profiles p WHERE p.id = p_user_id;

  SELECT count(*), COALESCE(sum(pg_column_size(a.*)), 0)
  INTO addr_n, addr_bytes
  FROM public.addresses a WHERE a.user_id = p_user_id;

  SELECT c.id INTO cart_id FROM public.carts c WHERE c.user_id = p_user_id LIMIT 1;
  SELECT count(*), COALESCE(sum(pg_column_size(c.*)), 0)
  INTO cart_n, cart_bytes
  FROM public.carts c WHERE c.user_id = p_user_id;

  IF cart_id IS NOT NULL THEN
    SELECT count(*), COALESCE(sum(pg_column_size(ci.*)), 0)
    INTO cart_item_n, cart_item_bytes
    FROM public.cart_items ci WHERE ci.cart_id = cart_id;
  END IF;

  SELECT w.id INTO wish_id FROM public.wishlists w WHERE w.user_id = p_user_id LIMIT 1;
  SELECT count(*), COALESCE(sum(pg_column_size(w.*)), 0)
  INTO wish_n, wish_bytes
  FROM public.wishlists w WHERE w.user_id = p_user_id;

  IF wish_id IS NOT NULL THEN
    SELECT count(*), COALESCE(sum(pg_column_size(wi.*)), 0)
    INTO wish_item_n, wish_item_bytes
    FROM public.wishlist_items wi WHERE wi.wishlist_id = wish_id;
  END IF;

  SELECT count(*), COALESCE(sum(pg_column_size(o.*)), 0)
  INTO order_n, order_bytes
  FROM public.orders o WHERE o.user_id = p_user_id;

  SELECT count(*), COALESCE(sum(pg_column_size(oi.*)), 0)
  INTO order_item_n, order_item_bytes
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE o.user_id = p_user_id;

  SELECT count(*), COALESCE(sum(pg_column_size(r.*)), 0)
  INTO review_n, review_bytes
  FROM public.reviews r WHERE r.user_id = p_user_id;

  SELECT count(*), COALESCE(sum(pg_column_size(il.*)), 0)
  INTO inv_n, inv_bytes
  FROM public.inventory_log il WHERE il.created_by = p_user_id;

  result := jsonb_build_object(
    'user_id', p_user_id,
    'total_bytes',
      profile_bytes + addr_bytes + cart_bytes + cart_item_bytes +
      wish_bytes + wish_item_bytes + order_bytes + order_item_bytes +
      review_bytes + inv_bytes,
    'buckets', jsonb_build_array(
      jsonb_build_object('key', 'profile', 'label', 'Profile', 'rows', CASE WHEN profile_bytes > 0 THEN 1 ELSE 0 END, 'bytes', profile_bytes, 'deletable', false, 'clearable_fields', jsonb_build_array('full_name','phone','avatar_url','email')),
      jsonb_build_object('key', 'addresses', 'label', 'Addresses', 'rows', addr_n, 'bytes', addr_bytes, 'deletable', true),
      jsonb_build_object('key', 'cart', 'label', 'Cart + items', 'rows', cart_n + cart_item_n, 'bytes', cart_bytes + cart_item_bytes, 'deletable', true),
      jsonb_build_object('key', 'wishlist', 'label', 'Wishlist + items', 'rows', wish_n + wish_item_n, 'bytes', wish_bytes + wish_item_bytes, 'deletable', true),
      jsonb_build_object('key', 'orders', 'label', 'Orders + line items', 'rows', order_n + order_item_n, 'bytes', order_bytes + order_item_bytes, 'deletable', true, 'warning', 'Deletes purchase history permanently'),
      jsonb_build_object('key', 'reviews', 'label', 'Reviews', 'rows', review_n, 'bytes', review_bytes, 'deletable', true),
      jsonb_build_object('key', 'inventory_log', 'label', 'Inventory log (as actor)', 'rows', inv_n, 'bytes', inv_bytes, 'deletable', true, 'note', 'Nulls created_by; keeps stock audit rows')
    )
  );

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_user_storage_breakdown(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_user_storage_breakdown(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_user_storage_breakdown(uuid) TO service_role;

-- ─────────────────────────────────────────────
-- Ranked user footprints (for list page)
-- ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_users_storage_summary()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('admin', 'manager')
  ) AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  SELECT COALESCE(jsonb_agg(row_data ORDER BY (row_data->>'approx_bytes')::bigint DESC), '[]'::jsonb)
  INTO result
  FROM (
    SELECT jsonb_build_object(
      'id', p.id,
      'email', p.email,
      'full_name', p.full_name,
      'role', p.role,
      'phone', p.phone,
      'created_at', p.created_at,
      'approx_bytes',
        COALESCE((SELECT sum(pg_column_size(a.*)) FROM public.addresses a WHERE a.user_id = p.id), 0) +
        COALESCE((SELECT sum(pg_column_size(c.*)) FROM public.carts c WHERE c.user_id = p.id), 0) +
        COALESCE((
          SELECT sum(pg_column_size(ci.*)) FROM public.cart_items ci
          JOIN public.carts c ON c.id = ci.cart_id WHERE c.user_id = p.id
        ), 0) +
        COALESCE((SELECT sum(pg_column_size(w.*)) FROM public.wishlists w WHERE w.user_id = p.id), 0) +
        COALESCE((
          SELECT sum(pg_column_size(wi.*)) FROM public.wishlist_items wi
          JOIN public.wishlists w ON w.id = wi.wishlist_id WHERE w.user_id = p.id
        ), 0) +
        COALESCE((SELECT sum(pg_column_size(o.*)) FROM public.orders o WHERE o.user_id = p.id), 0) +
        COALESCE((
          SELECT sum(pg_column_size(oi.*)) FROM public.order_items oi
          JOIN public.orders o ON o.id = oi.order_id WHERE o.user_id = p.id
        ), 0) +
        COALESCE((SELECT sum(pg_column_size(r.*)) FROM public.reviews r WHERE r.user_id = p.id), 0) +
        COALESCE((SELECT sum(pg_column_size(pr.*)) FROM public.profiles pr WHERE pr.id = p.id), 0) +
        COALESCE((SELECT sum(pg_column_size(il.*)) FROM public.inventory_log il WHERE il.created_by = p.id), 0),
      'orders_count', (SELECT count(*) FROM public.orders o WHERE o.user_id = p.id),
      'addresses_count', (SELECT count(*) FROM public.addresses a WHERE a.user_id = p.id),
      'reviews_count', (SELECT count(*) FROM public.reviews r WHERE r.user_id = p.id)
    ) AS row_data
    FROM public.profiles p
  ) s;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_users_storage_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_users_storage_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_users_storage_summary() TO service_role;
