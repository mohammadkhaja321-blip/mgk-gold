# Environment Setup — Delhivery & Internal Bridge

> **NEVER** put Delhivery tokens or `INTERNAL_SERVICE_SECRET` in `NEXT_PUBLIC_*` variables, frontend code, or Git.

## 1. `apps/admin-backend/.env` (Local Staging) / Render Environment (Production)

```env
# staging (default) | production
DELHIVERY_ENV=staging
DELHIVERY_API_TOKEN=
DELHIVERY_PICKUP_LOCATION=
DELHIVERY_WEBHOOK_SECRET=
DELHIVERY_SCAN_WEBHOOK_AUTH=
DELHIVERY_DOCUMENT_WEBHOOK_AUTH=
# Optional tuning
DELHIVERY_TIMEOUT_MS=12000
DELHIVERY_MAX_RETRIES=2

# Shared secret for read-only customer-backend -> admin-backend shipping bridge
INTERNAL_SERVICE_SECRET=
```

## 2. `apps/customer-backend/.env` (Local) / Render Environment (Production)

```env
# Base URL of admin-backend (e.g. http://localhost:4100 locally)
ADMIN_BACKEND_INTERNAL_URL=http://localhost:4100
# Must match INTERNAL_SERVICE_SECRET in admin-backend exactly
INTERNAL_SERVICE_SECRET=
```

## Startup Behavior

- If `DELHIVERY_API_TOKEN` is unset, `admin-backend` **still boots cleanly** and reports `checks.delhivery.configured: false` on `GET /health`.
- If `ADMIN_BACKEND_INTERNAL_URL` / `INTERNAL_SERVICE_SECRET` are unset, `customer-backend` degrades gracefully on serviceability/TAT/tracking so checkout never breaks while configuring locally.
- Switching to production requires explicitly setting `DELHIVERY_ENV=production` **plus** production token, warehouse name, and webhook secrets.
