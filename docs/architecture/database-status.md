# Shared Database Status — MGK Gold Covering

**Database:** Supabase Postgres (single shared project for customer + admin)  
**ORM:** None — SQL + Supabase JS clients  
**Security:** Row Level Security (`rls.sql`) + `is_admin()` helper

## Apply order (Supabase SQL Editor)

1. `schema.sql` — create tables, indexes, triggers
2. `rls.sql` — enable RLS + policies
3. `seed.sql` — demo categories + products (optional)
4. Create Auth users in Supabase Dashboard
5. Promote admin:

```sql
UPDATE profiles SET role = 'admin' WHERE email = 'your-admin@email.com';
```

## Table status (v1)

| Table | Purpose | Customer API | Admin API | Status |
|-------|---------|--------------|-----------|--------|
| `profiles` | User profile + role (`customer` / `admin` / `manager`) | read/update self | read all | Ready |
| `categories` | Catalog categories | public read | CRUD | Ready |
| `products` | Product catalog + stock | public active read | CRUD + soft delete | Ready |
| `product_images` | Extra product images | read with product | manage (API next) | Schema ready |
| `product_variants` | Size/color variants | public read | manage (API next) | Schema ready |
| `addresses` | Shipping addresses | user CRUD | read | Ready |
| `carts` / `cart_items` | Shopping cart | user CRUD | — | Ready |
| `wishlists` / `wishlist_items` | Wishlist | user toggle | — | Ready |
| `orders` / `order_items` | Checkout + history | create + own read | list + status update | Ready |
| `reviews` | Product reviews | schema/RLS only | manage (API next) | Schema ready |
| `coupons` | Discount codes | public active read | manage (API next) | Schema ready |
| `collections` / `collection_products` | Merchandising sets | public read + detail | CRUD + add/remove products | Ready |
| `inventory_log` | Stock audit trail | written on order | adjust + log read | Ready |

## Roles

| Role | Access |
|------|--------|
| `customer` | Storefront, own cart/orders/addresses |
| `manager` | Admin panel (same policies as admin) |
| `admin` | Full catalog, inventory, order management |

## Env keys needed by backends

Both `customer/cust_backend` and `admin/admin_backend` need:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (or publishable key)
- `SUPABASE_SERVICE_ROLE_KEY` (Dashboard → Project Settings → API)

Service role is used for: order creation stock decrement, inventory adjustments, admin listing of all rows.

## Notes

- Customer and admin websites are separate deploys; they **must** point at the **same** Supabase project.
- Do not commit real service-role keys. Use `.env` locally / secrets in hosting.
- Legacy monolith folder `mgk-gold-covering/` is the pre-split source; active apps live under `customer/` and `admin/`.
