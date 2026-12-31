# MGK Gold Covering — WhatsApp Cloud API Setup Guide

End-to-end integration of Meta's **WhatsApp Cloud API** inside the MGK Gold Admin Panel (`/whatsapp`).

## Architecture Overview

- **Database:** `database/migrations/whatsapp_cloud_api.sql`
  - `whatsapp_accounts` (metadata only — **no tokens or secrets stored in DB**)
  - `whatsapp_conversations` (customer phone, unread count, 24-hour session window, optional link to MGK `profiles`)
  - `whatsapp_messages` (text, template, media, interactive, echoes, delivery ticks, `wamid` dedupe)
  - `whatsapp_templates` (synced from Meta + local drafts + approval/quality status)
  - `whatsapp_webhook_logs` (auditing, signature status, deduplication)
  - Strict RLS enabled on all 5 tables with **no anon/customer policies**.
- **Backend (`apps/admin-backend`):**
  - Admin routes (all protected by `requireAdmin`): `/api/whatsapp/*`
  - Public Meta webhook: `/api/webhooks/whatsapp` (`GET` verification + `POST` HMAC-SHA256 `X-Hub-Signature-256` against raw body)
- **Frontend (`apps/admin-frontend`):**
  - `/whatsapp` page with **Chats**, **Templates**, and **Setup & Webhooks** tabs.

## 1. Run the Database Migration

Open **Supabase SQL Editor** and execute:

```
database/migrations/whatsapp_cloud_api.sql
```

This migration is additive and idempotent (safe to re-run).

## 2. Configure Environment Variables (Backend Only)

Add these to `apps/admin-backend/.env` locally (and Render Environment Variables in production):

```env
WHATSAPP_API_VERSION=v23.0
WHATSAPP_PHONE_NUMBER_ID=<from Meta App Dashboard -> WhatsApp -> API Setup>
WHATSAPP_WABA_ID=<WhatsApp Business Account ID>
WHATSAPP_ACCESS_TOKEN=<permanent System User token with whatsapp_business_messaging + whatsapp_business_management>
WHATSAPP_VERIFY_TOKEN=<generate a strong random string>
WHATSAPP_APP_SECRET=<from Meta App Dashboard -> App Settings -> Basic -> App Secret>
WHATSAPP_WEBHOOK_BASE_URL=https://mgk-admin-backend.onrender.com
```

> **Security:** Never put any WhatsApp token, verify token, or app secret in `NEXT_PUBLIC_*` or frontend files.

## 3. Meta App Dashboard Webhook Setup

1. Go to **Meta App Dashboard → WhatsApp → Configuration → Webhook**.
2. Set **Callback URL** to:
   - Production: `https://<your-admin-backend-domain>/api/webhooks/whatsapp`
   - Local testing: `<your-dev-tunnel-or-ngrok-https-url>/api/webhooks/whatsapp`
3. Set **Verify token** to the exact value of `WHATSAPP_VERIFY_TOKEN`.
4. Click **Verify and save**.
5. Subscribe to these webhook fields:
   - `messages` (incoming chats + sent/delivered/read/failed receipts)
   - `message_template_status_update` (approval / rejection updates)
   - `message_template_quality_update` (template quality rating changes)
   - `account_update` (phone number quality rating updates)

## 4. Production Token (Permanent System User Token)

Temporary tokens generated in Meta's API Setup screen expire after 24 hours. For production:

1. Open **Meta Business Suite → Business Settings → Users → System Users**.
2. Create an Admin System User and assign your WhatsApp Business Account (`Full control`).
3. Generate a token with scopes:
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`
4. Store that token as `WHATSAPP_ACCESS_TOKEN` in Render.

## 5. Templates & the 24-Hour Rule

- Free-form **Text**, **Media**, and **Interactive Button** messages are only allowed within the **24-hour customer service window** after the customer's last incoming message.
- Outside that window (or to start a new chat), send an **APPROVED** template message.
- In `/whatsapp → Templates`, click **Sync from Meta** to pull existing templates, or create a draft and click **Submit to Meta**.

## 6. Verification Checklist

1. `GET /health` shows `checks.whatsapp.configured: true` (no secret values returned).
2. `GET /api/whatsapp/status` returns `401` without admin JWT.
3. `GET /api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<wrong>&hub.challenge=123` returns `403`.
4. `GET /api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<correct>&hub.challenge=123` returns `200` with `123`.
5. `POST /api/webhooks/whatsapp` with missing/invalid `X-Hub-Signature-256` returns `401` when `WHATSAPP_APP_SECRET` is set.
6. Send a test message from your phone to the WhatsApp Business number and confirm it appears in `/whatsapp → Chats`.
