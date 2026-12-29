# Monorepo Architecture Overview

## Applications (`apps/`)

| App | Framework | Port | Responsibility |
|-----|-----------|------|----------------|
| `apps/customer-frontend` | Next.js 16 + React 19 | 3000 | Public storefront, cart, checkout, wishlist, account, partner portal |
| `apps/customer-backend` | Express + TypeScript | 4000 | Storefront REST API, phone OTP auth, Razorpay + webhooks, inventory reservation expiry worker |
| `apps/admin-frontend` | Next.js 16 + React 19 | 3001 | Admin dashboard, product/media manager, inventory & reservation console, orders, partners |
| `apps/admin-backend` | Express + TypeScript | 4100 | Admin-only REST API (`requireAdmin`), signed Cloudinary uploads/cleanup, atomic stock adjustments |

## Shared Packages (`packages/`)

| Package | Purpose |
|---------|---------|
| `@mgk/config` | Centralized `urls.json` (local/tunnel/live) and origin resolver utilities |
| `@mgk/shared` | Shared domain types (`OrderStatus`, `PaymentStatus`, `ReservationStatus`, `StockBreakdown`) and pure helpers (`slugify`, `formatINR`, `computeAvailableStock`) |
| `@mgk/validation` | Reusable Zod schemas (URL normalization, UUID, pagination, order/payment/inventory adjustment) |

## Key Design Decisions

- **Independent deployability:** Each app retains its own `package.json`, `package-lock.json`, and build config so Vercel and AWS can deploy each service independently without cross-app coupling.
- **Database-native inventory safety:** Reservations use PostgreSQL row locking (`FOR UPDATE` in sorted `product_id` order), `FOR UPDATE SKIP LOCKED` expiration sweeps, and idempotency keys rather than Redis.
- **Zero frontend secret exposure:** Private Supabase service-role keys, Razorpay secrets, SMSLocal keys, and Cloudinary API secrets reside exclusively in backend environments.
