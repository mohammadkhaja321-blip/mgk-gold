# Delhivery Webhook Setup

Delhivery configures **Scan Push** and **Document / POD Push** as two separate webhooks.

## Application Endpoints (`apps/admin-backend`)

| Webhook Type | Method & Path | Auth Env Var |
| --- | --- | --- |
| Scan / Status Push | `POST /api/webhooks/delhivery/scan` | `DELHIVERY_SCAN_WEBHOOK_AUTH` (or `DELHIVERY_WEBHOOK_SECRET`) |
| Document / POD Push | `POST /api/webhooks/delhivery/document` | `DELHIVERY_DOCUMENT_WEBHOOK_AUTH` (or `DELHIVERY_WEBHOOK_SECRET`) |

## Authentication

Send the configured token in any of these headers:
- `x-delhivery-auth: <secret>`
- `x-webhook-secret: <secret>`
- `Authorization: Bearer <secret>` (or `Token <secret>`)

In `production`, requests are **rejected (`401`)** when no webhook secret is configured (fail closed).

## Reliability Features

- Raw payload archived in `shipping_webhook_events` before processing.
- SHA-256 `dedupe_key` prevents duplicate webhook processing.
- Failed events are retained with `processing_status = 'failed'` and can be reprocessed from **Admin → Shipping & Logistics → Settings & Webhooks → Retry**.
- Manual **Sync** (`POST /api/shipping/shipments/:id/sync-tracking`) recovers any missed webhook events.

## Activation Checklist

Do **not** mark webhooks active until:
1. Delhivery account manager registers the public Render URLs for both webhooks.
2. Auth headers match the Render env vars.
3. A real staging test push arrives in `shipping_webhook_events` with `auth_valid = true` and `processing_status = 'processed'`.
4. Flip `scan_webhook_active` / `document_webhook_active` in `shipping_providers`.
