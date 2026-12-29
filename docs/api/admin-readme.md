# Admin App — MGK Gold Covering

Separate admin website for catalog, inventory, and order operations. Uses the **same Supabase database** as the customer app, but a different frontend + backend deploy.

## Folders

| Folder | Stack | Port | Role |
|--------|-------|------|------|
| `admin_front/` | Next.js 16 + React 19 + Tailwind 4 | 3001 | Admin panel UI |
| `admin_backend/` | Express + TypeScript + Supabase | 4100 | Admin REST API |

> Note: Your original nesting put `admin_backend` inside `admin_front`. That was fixed — they are **siblings** under `admin/`.

## Access control

- Login via `/api/auth/login`
- Backend checks `profiles.role` ∈ (`admin`, `manager`)
- Promote a user after signup:

```sql
UPDATE profiles SET role = 'admin' WHERE email = 'you@example.com';
```

## Backend API (`admin_backend`)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/login` | Admin login (rejects non-admin) |
| GET | `/api/auth/me` | Current admin profile |
| GET | `/api/dashboard` | Stats, low stock, recent orders |
| GET/POST/PATCH/DELETE | `/api/products` | Catalog management (delete = soft deactivate) |
| GET | `/api/inventory` | Stock list |
| POST | `/api/inventory/adjust` | +/- stock + inventory_log |
| GET | `/api/inventory/log` | Audit trail |
| GET/PATCH | `/api/orders` | List + update status / payment |
| GET/POST/PATCH/DELETE | `/api/categories` | Category management |

### Run

```bash
cd admin_backend
cp .env.example .env
npm install
npm run dev   # http://localhost:4100
```

## Frontend (`admin_front`)

Pages:

- `/login` — admin sign-in
- `/dashboard` — KPIs, low stock, recent orders
- `/products` — list + create + deactivate
- `/inventory` — adjust stock + view log
- `/orders` — filter + update fulfillment / mark paid
- `/categories` — create + deactivate
- `/collections` — create, add products, deactivate
- `/products/[id]` — edit product details / flags

### Run

```bash
cd admin_front
cp .env.example .env.local
npm install
npm run dev   # http://localhost:3001
```

`NEXT_PUBLIC_ADMIN_API_URL` must point at the admin backend.

## Shared database

See [`../shared/database/DATABASE_STATUS.md`](../shared/database/DATABASE_STATUS.md).

Admin writes products/inventory here → customer API reads the same rows for the storefront.

## Deploy

Deploy admin front and admin backend separately from customer. Restrict CORS on `admin_backend` to the admin site origin only.
