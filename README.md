# MGK Gold Covering — E-commerce Monorepo

Premium gold-covering jewellery e-commerce platform organized as a clean, independently deployable **npm workspaces monorepo** sharing a single Supabase PostgreSQL database.

## Technology Stack

- **Frontends:** Next.js `16.3.8` (App Router), React `19.2.8`, TypeScript, Tailwind CSS v4
- **Backends:** Express 4, TypeScript, Zod, Multer
- **Database & Auth:** Supabase PostgreSQL, Supabase JS, Row Level Security (RLS), atomic RPC inventory reservations
- **Payments:** Razorpay (Orders API, signature verification, idempotent webhooks) + Cash on Delivery (COD)
- **Media:** Cloudinary (signed uploads via `ecommerce_products`, optimized `f_auto,q_auto` delivery)
- **Deployments:** Vercel (frontends) & AWS ECS/App Runner/EC2 via Docker (backends)

## Architecture

```text
[Customer Frontend (Vercel :3000)] ──► [Customer Backend (AWS :4000)] ──┐
                                                                        ├──► [Supabase PostgreSQL + Auth + RLS]
[Admin Frontend    (Vercel :3001)] ──► [Admin Backend    (AWS :4100)] ──┘
                                                  │
                                      ┌───────────┴───────────┐
                                      ▼                       ▼
                                [Cloudinary]             [Razorpay]
```

## Folder Structure

```text
MGK_GOLD_PROJECT_2/
├── apps/
│   ├── customer-frontend/     # Next.js storefront (port 3000)
│   ├── customer-backend/      # Express customer API + expiry worker (port 4000)
│   ├── admin-frontend/        # Next.js admin panel (port 3001)
│   └── admin-backend/         # Express admin API + Cloudinary manager (port 4100)
├── packages/
│   ├── config/                # @mgk/config — centralized urls.json & URL helpers
│   ├── shared/                # @mgk/shared — shared types & pure utilities
│   └── validation/            # @mgk/validation — reusable Zod schemas
├── database/
│   ├── migrations/            # Ordered Supabase SQL migrations
│   └── seed/                  # Demo seed data (seed.sql)
├── docs/
│   ├── architecture/          # System overview & DB status docs
│   ├── deployment/            # Vercel & AWS deployment guides
│   └── api/                   # Customer & Admin API references
├── .github/
│   ├── workflows/             # Per-app CI workflows
│   └── PULL_REQUEST_TEMPLATE.md
├── .env.example               # Centralized URL & public Cloudinary config template
├── .gitignore                 # Protects secrets, Documents/, build artifacts
├── package.json               # Root npm workspaces scripts
├── README.md
└── SETUP.md
```

## Quick Start

### 1. Environment Setup

Copy the templates and fill in real credentials (never commit real `.env` files):

```powershell
# Root centralized URLs & non-secret Cloudinary config
Copy-Item .env.example .env

# App-specific env files
Copy-Item apps\customer-backend\.env.example apps\customer-backend\.env
Copy-Item apps\customer-frontend\.env.example apps\customer-frontend\.env.local
Copy-Item apps\admin-backend\.env.example apps\admin-backend\.env
Copy-Item apps\admin-frontend\.env.example apps\admin-frontend\.env.local
```

> **Security:** Keep `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SMSLOCAL_API_KEY`, and `CLOUDINARY_API_SECRET` strictly in backend `.env` files — never in `NEXT_PUBLIC_*` variables.

### 2. Install Dependencies

Each app remains independently installable (preserving lockfiles for isolated Vercel/AWS deploys):

```powershell
npm --prefix apps/customer-backend install
npm --prefix apps/customer-frontend install
npm --prefix apps/admin-backend install
npm --prefix apps/admin-frontend install
```

### 3. Run Locally (4 Terminals)

```powershell
npm run dev:customer-backend   # http://localhost:4000
npm run dev:customer-frontend  # http://localhost:3000
npm run dev:admin-backend      # http://localhost:4100
npm run dev:admin-frontend     # http://localhost:3001
```

## Build, Typecheck & Lint Commands

```powershell
# All apps
npm run typecheck
npm run build
npm run lint

# Individual apps
npm run build:customer-frontend
npm run build:customer-backend
npm run build:admin-frontend
npm run build:admin-backend

npm run typecheck:customer-frontend
npm run typecheck:customer-backend
npm run typecheck:admin-frontend
npm run typecheck:admin-backend
```

## Database Migrations

Run in Supabase SQL Editor in order for a fresh project (for an existing database, apply only missing incremental migrations — see [`docs/architecture/database-readme.md`](docs/architecture/database-readme.md)):

1. `database/migrations/schema.sql` (new project only)
2. `database/migrations/rls.sql`
3. `database/migrations/phone_otp.sql`
4. `database/migrations/add_media_type.sql`
5. `database/migrations/cloudinary_public_id.sql`
6. `database/migrations/admin_customer_tools.sql`
7. `database/migrations/fix_unique_constraints.sql`
8. `database/migrations/inventory_reservations.sql`
9. `database/seed/seed.sql` (optional demo catalog)

## Git Workflow & Conventions

- **Branches:**
  - `main` — production
  - `develop` — integration
  - `feature/*` — new features
  - `fix/*` — bug fixes
  - `hotfix/*` — urgent production fixes
  - `release/*` — release preparation
- **Commits (Conventional Commits):** `feat:`, `fix:`, `docs:`, `refactor:`, `perf:`, `test:`, `chore:`
- **CI:** Independent GitHub Actions workflows in `.github/workflows/` verify TypeScript, lint, and builds per affected app. No automatic deploys run on untested code.

## Documentation

- Setup checklist: [`SETUP.md`](SETUP.md)
- Architecture: [`docs/architecture/monorepo-overview.md`](docs/architecture/monorepo-overview.md)
- Database status: [`docs/architecture/database-status.md`](docs/architecture/database-status.md)
- Deployment (Vercel + AWS): [`docs/deployment/deployment-guide.md`](docs/deployment/deployment-guide.md)
- API reference: [`docs/api/overview.md`](docs/api/overview.md)
