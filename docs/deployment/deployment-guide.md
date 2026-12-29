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

## 3. Customer Backend — AWS (ECS / App Runner / EC2)

- **Docker context:** `apps/customer-backend`
- **Dockerfile:** `apps/customer-backend/Dockerfile`
- **Port:** `4000` (health check: `GET /health`)
- **Required Env Vars:**
  - `PORT=4000`, `NODE_ENV=production`
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `CORS_ORIGIN` (comma-separated production customer frontend origins)
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
  - `RESERVATION_TTL_MINUTES=10`, `RESERVATION_SWEEP_INTERVAL_MS=30000`
  - `OTP_MODE=production`, `SMSLOCAL_*`
- **Webhook:** Subscribe Razorpay webhook (`https://<customer-api>/api/payments/webhook`) to `payment.captured`, `payment.failed`, and `refund.processed`.

## 4. Admin Backend — AWS (ECS / App Runner / EC2)

- **Docker context:** `apps/admin-backend`
- **Dockerfile:** `apps/admin-backend/Dockerfile`
- **Port:** `4100` (health check: `GET /health`)
- **Required Env Vars:**
  - `PORT=4100`, `NODE_ENV=production`
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `CORS_ORIGIN` (production admin frontend origin only)
  - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_PRESET=ecommerce_products`, `CLOUDINARY_ASSET_FOLDER=ecommerce/products`
