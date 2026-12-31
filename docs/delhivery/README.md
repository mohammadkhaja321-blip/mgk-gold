# Delhivery B2C Logistics Integration — MGK Gold Covering

This folder documents the enterprise Delhivery B2C shipping, NDR, RTO, webhook, and COD reconciliation integration built into the MGK Gold Covering monorepo.

## Core Design Principles

1. **Single Server-Side Courier Client:** The Delhivery client and API token live **only** in `apps/admin-backend/src/lib/delhivery/`. Customer-facing serviceability, TAT, and tracking reads go through a secret-authenticated read-only internal bridge (`customer-backend` → `admin-backend/api/internal/shipping`).
2. **Explicit Admin Approval Required:** Orders are **never** automatically manifested to Delhivery on placement. Admins verify the address, payment status, and packed parcel weight/dimensions in `/shipping` → **Pending Approval** before creating a shipment.
3. **Strict Financial Separation:**
   `Delivered` ≠ `COD Collected` ≠ `Remitted` ≠ `Bank Credited`.
   All financial figures use exact integer paise (`*_paise BIGINT`).
4. **Strict Product Privacy:** Admin-only `net_quantity` / `net_quantity_unit` is completely separate from inventory `stock_quantity` and packed parcel `actual_weight_grams`, and is stripped server-side from all customer APIs.
5. **Local/Staging First:** Everything defaults to `DELHIVERY_ENV=staging`. Do not switch to `production` until warehouse, webhooks, and staging tests are signed off.

## Documents in This Folder

- [API_INTEGRATION.md](./API_INTEGRATION.md) — Endpoint map & payload rules
- [ENVIRONMENT_SETUP.md](./ENVIRONMENT_SETUP.md) — Env vars for admin & customer backends
- [SHIPMENT_LIFECYCLE.md](./SHIPMENT_LIFECYCLE.md) — Normalized statuses, NDR, RTO & RVP
- [COD_RECONCILIATION.md](./COD_RECONCILIATION.md) — COD ledger, CSV import & bank matching
- [WEBHOOK_SETUP.md](./WEBHOOK_SETUP.md) — Scan Push & Document Push activation guide
- [ADMIN_GUIDE.md](./ADMIN_GUIDE.md) — Day-to-day operations guide for MGK admins
- [../product/NET_QUANTITY.md](../product/NET_QUANTITY.md) — Admin-only product net quantity specification
