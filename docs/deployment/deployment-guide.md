# Deployment Guide (Vercel + AWS)

Each of the four applications deploys independently and connects to the **same Supabase PostgreSQL project**.

## 1. Customer Frontend — Vercel

- **Root Directory:** `apps/customer-frontend`
- **Config:** `apps/customer-frontend/vercel.json`
- **Required Env Vars:**
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
  - `NEXT_PUBLIC_CUSTOMER_API_URL` (AWS customer backend URL)
  - `NEXT_PUBLIC_SITE_URL` (production storefront URL)
  - `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`
  - `NEXT_PUBLIC_RAZORPAY_KEY_ID` (public key ID only)
  - `NEXT_PUBLIC_STORE_NAME`, `NEXT_PUBLIC_SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_EMAIL`

## 2. Admin Frontend — Vercel (Separate Project)

- **Root Directory:** `apps/admin-frontend`
- **Config:** `apps/admin-frontend/vercel.json`
- **Required Env Vars:**
  - `NEXT_PUBLIC_ADMIN_API_URL` (AWS admin backend URL)
  - `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`

## 3. Customer Backend — Render (Current Production) / AWS

- **Live URL:** `https://mgk-customer-backend.onrender.com`
- **Production Frontend Origin:** `https://mgk-gold.vercel.app`
- **Root Directory (Render):** `apps/customer-backend`
- **Build Command (Render):** `npm ci && npm run build`
- **Start Command (Render):** `npm start`
- **Docker context (AWS alternative):** `apps/customer-backend` (`Dockerfile`)
- **Health check:** `GET /health`
- **Outbound IP Ranges (Whitelist in Supabase → Project Settings → Database → Network Restrictions):**
  - `74.220.52.0/24`
  - `74.220.60.0/24`
- **Required Env Vars:**
  - `NODE_ENV=production`
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `CORS_ORIGIN=https://mgk-gold.vercel.app` (plus any custom domains, comma-separated)
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
  - `GOOGLE_MAPS_API_KEY` *(optional; falls back to OpenStreetMap Nominatim + Photon if unset/unbilled)*
  - `RESERVATION_TTL_MINUTES=10`, `RESERVATION_SWEEP_INTERVAL_MS=30000`
  - `OTP_MODE=production`, `SMSLOCAL_*`
- **Webhook:** Subscribe Razorpay webhook (`https://mgk-customer-backend.onrender.com/api/payments/webhook`) to `payment.captured`, `payment.failed`, and `refund.processed`.

## 4. Admin Backend — Render / AWS (ECS / App Runner / EC2)

- **Root Directory (Render):** `apps/admin-backend`
- **Docker context:** `apps/admin-backend` (`apps/admin-backend/Dockerfile`, Node `22-alpine`)
- **Build Command (Render, if not Docker):** `npm ci && npm run build`
- **Start Command (Render, if not Docker):** `npm start`
- **Port:** `4100` (Render overrides with `PORT`) · **Health check:** `GET /health` (`GET /health?check=db` for DB diagnostics)
- **Outbound IP Ranges (Render — whitelist in Supabase if using Network Restrictions):** `74.220.52.0/24`, `74.220.60.0/24`
- **Required Env Vars:**
  - `NODE_ENV=production`
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `CORS_ORIGIN` (production admin frontend origin, plus optional Vercel preview wildcard like `https://<admin-project>-*-<team>.vercel.app`, comma-separated)
  - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_PRESET=ecommerce_products`, `CLOUDINARY_ASSET_FOLDER=ecommerce/products` (or `CLOUDINARY_URL`)
