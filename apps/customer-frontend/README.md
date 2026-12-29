# Customer Frontend

Next.js storefront for MGK Gold Covering.

## Run

```bash
npm install
cp .env.example .env.local
npm run dev   # http://localhost:3000
```

Requires `NEXT_PUBLIC_CUSTOMER_API_URL` (default `http://localhost:4000`).

## Wired to API (v1 continue)

| Page | Behavior |
|------|----------|
| Home | Categories + featured / bestsellers / new from API (demo fallback) |
| Shop | Search, category, sort, pagination via API |
| Categories | Category grid page |
| Category | Products filtered by category id |
| Product | Load by slug; add to cart / wishlist |
| Cart | Live cart from API (auth required) |
| Wishlist | Live wishlist from API |
| Checkout | Address + COD order placement via `/api/orders` |
| Account | Live profile, orders, addresses CRUD |
| Login | Signup/login; honors `?next=` redirect |
| Header | Live cart badge + search → shop |

If the API or DB is unavailable, catalog pages fall back to local demo data so the UI still loads.
