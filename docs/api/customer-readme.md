# Customer App — MGK Gold Covering

Customer-facing storefront and API. Deployed separately from admin. Shares the Supabase database with the admin stack.

## Folders

| Folder | Stack | Port | Role |
|--------|-------|------|------|
| `cust_front/` | Next.js 16 + React 19 + Tailwind 4 | 3000 | Public jewellery storefront |
| `cust_backend/` | Express + TypeScript + Supabase | 4000 | Customer REST API |

## Backend API (`cust_backend`)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/health` | no | Health check |
| POST | `/api/auth/signup` | no | Create customer |
| POST | `/api/auth/login` | no | Login → JWT session |
| GET | `/api/auth/me` | yes | Profile |
| PATCH | `/api/auth/me` | yes | Update profile |
| GET | `/api/products` | no | List/filter products |
| GET | `/api/products/slug/:slug` | no | Product detail |
| GET | `/api/categories` | no | Active categories |
| GET/POST/PATCH/DELETE | `/api/cart…` | yes | Cart |
| GET/POST | `/api/wishlist…` | yes | Wishlist |
| GET/POST | `/api/orders…` | yes | Place & list orders |
| CRUD | `/api/addresses…` | yes | Shipping addresses |

### Run

```bash
cd cust_backend
cp .env.example .env
# Fill SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
npm install
npm run dev
```

## Frontend (`cust_front`)

Migrated from the previous `mgk-gold-covering` monolith.

- Pages: home, shop, category, product, cart, checkout, wishlist, account, login, about, contact
- Design system: gold / burgundy / cream tokens in `src/app/globals.css`
- API helper: `src/lib/api.ts` → calls `NEXT_PUBLIC_CUSTOMER_API_URL`
- Supabase client helpers remain for session-aware server components

### Run

```bash
cd cust_front
cp .env.example .env.local
npm install
npm run dev
```

Set `NEXT_PUBLIC_CUSTOMER_API_URL=http://localhost:4000` (or your deployed API).

## What works today

- Robust Express customer API against shared DB
- Storefront UI with premium design
- Home / shop / categories / category / product load from API (demo fallback offline)
- Login/signup (`?next=` redirect), cart badge, wishlist, COD checkout
- Account: profile edit, order history, address CRUD
- Order placement decrements stock and writes `inventory_log`

## Follow-ups

- Finish Razorpay payment flow
- Reviews + coupons admin UI
- Cloudinary upload widget in admin (URL field works today)

## Deploy

Deploy `cust_front` and `cust_backend` as **two** services. Point both at the same Supabase project used by admin.
