# MGK Setup Checklist

## How to run (PowerShell — 4 terminals)

Do **not** use `&&` on older PowerShell. Run these separately:

**Terminal 1 — Customer API**
```powershell
cd C:\Users\prabh\Downloads\MGK_GOLD_PROJECT_2\apps\customer-backend
npm run dev
```

**Terminal 2 — Customer website**
```powershell
cd C:\Users\prabh\Downloads\MGK_GOLD_PROJECT_2\apps\customer-frontend
npm run dev
```

**Terminal 3 — Admin API**
```powershell
cd C:\Users\prabh\Downloads\MGK_GOLD_PROJECT_2\apps\admin-backend
npm run dev
```

**Terminal 4 — Admin website**
```powershell
cd C:\Users\prabh\Downloads\MGK_GOLD_PROJECT_2\apps\admin-frontend
npm run dev
```

## Access links

| App | URL |
|-----|-----|
| **Customer website** | http://localhost:3000 |
| **Admin website** | http://localhost:3001 |
| Customer API health | http://localhost:4000/health |
| Admin API health | http://localhost:4100/health |

Admin login: http://localhost:3001/login  
(User must have `profiles.role = 'admin'`)

## Product images (Cloudinary)

1. Credentials live in `apps/admin-backend/.env` (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`).
2. Restart the Admin API after changing those values.
3. In Admin → **Products** → Add / Edit product → click **Upload to Cloudinary**, pick a JPG/PNG/WebP (max 8MB).
4. Preview appears; the returned URL is saved on the product as `cloudinary_image` when you click Save.
5. You can still paste any public image URL instead of uploading.

Images are stored under the Cloudinary folder `mgk-gold/products`.

## Phone OTP login (SMSLocal + development mode)

Customer login is **phone → OTP → session** (no password). Secrets stay on `cust_backend` only.

### 1) Create OTP table (once)

Run in Supabase SQL Editor: `database/migrations/phone_otp.sql`

### 2) Backend env (`apps/customer-backend/.env`)

```
OTP_MODE=development
OTP_DEV_CODE=123456

SMSLOCAL_API_KEY=your_key
SMSLOCAL_API_URL=https://app.smslocal.in/api/smsapi
SMSLOCAL_ROUTE=1
SMSLOCAL_SENDER=XXXXXX
SMSLOCAL_TEMPLATE_ID=your_19_digit_dlt_id
SMSLOCAL_MESSAGE_TEMPLATE=Your MGK GOLD COVERING verification code is {otp}. This code is valid for 5 minutes. Do not share this code with anyone.
```

- **development**: no real SMS; OTP is always `123456` (shown on screen). Saves credits.
- **production**: sends via SMSLocal. Requires DLT **sender** + **templateid** that match the message body exactly.

Never put `SMSLOCAL_API_KEY` in a `NEXT_PUBLIC_` variable.

### 3) Flow

`POST /api/auth/send-otp` → server generates OTP → SMSLocal (or dev)  
`POST /api/auth/verify-otp` → server verifies → creates/finds Supabase user → session

Limits: 6-digit, 5 min validity, 60s resend, 5 verify attempts, 5 sends/hour/phone, IP rate limit.

### 4) Providers (abstraction)

```
cust_backend/src/lib/otp/
  provider.ts
  development.ts
  smslocal.ts
  index.ts
```

## Auth emails (optional legacy email/password)

Email confirmation links still work for `/api/auth/signup` + `/api/auth/login`. Prefer phone OTP for customers.

### Supabase template (Confirm signup)

Use a **link** (default style is fine):

```html
<h2>Confirm your email</h2>
<p>Follow the link below to confirm your email and finish signing up with MGK Gold Covering.</p>
<p><a href="{{ .ConfirmationURL }}">Confirm email address</a></p>
<p style="color:#888;font-size:12px;">OTP verification is coming soon.</p>
```

### SMTP (needed so the link email is delivered)

Same free Resend steps as below. Without SMTP, signup returns “Error sending confirmation email”.

### Redirect URL

In Supabase → **Authentication** → **URL Configuration**, add:

- `http://localhost:3000/auth/callback`
- `http://localhost:3000/**`
- Your production URLs when deployed

Site URL (local): `http://localhost:3000`

### Free production email (SMTP) — step by step

You need: a free **Resend** account + a **domain you own** (Namecheap, GoDaddy, Cloudflare, etc.).  
`onboarding@resend.dev` only works for testing to *your own* inbox — not for real customers.

### Step 1 — Resend account

1. Go to [https://resend.com](https://resend.com) → sign up (free).
2. Open **API Keys** → **Create API Key** → copy it (starts with `re_…`).  
   Keep it secret — this is your SMTP password.

### Step 2 — Add and verify your domain (required for production)

1. In Resend → **Domains** → **Add Domain** (e.g. `yourdomain.com`).
2. Resend shows DNS records (SPF, DKIM, sometimes DMARC).
3. In your domain DNS panel (Cloudflare / registrar), add those records exactly.
4. Back in Resend, click **Verify**. Wait until status is **Verified** (can take a few minutes–hours).
5. You will send from something like: `noreply@yourdomain.com` or `auth@yourdomain.com`.

Free Resend limits (enough to start): ~100 emails/day, ~3,000/month.

### Step 3 — Enable custom SMTP in Supabase

1. Open [Supabase Dashboard](https://supabase.com/dashboard) → your project.
2. **Authentication** → **Emails** (or **SMTP Settings**) → enable **Custom SMTP**.
3. Fill:

| Field | Value |
|--------|--------|
| Sender email | `noreply@yourdomain.com` (must match verified domain) |
| Sender name | `MGK Gold` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | your Resend API key (`re_…`) |
| Min interval | `60` |

4. **Save**.

### Step 4 — Confirm signup email template (link)

1. **Authentication** → **Email Templates** → **Confirm signup**.
2. Subject: `Confirm your MGK Gold account`
3. Body: use the link template at the top of this section (`{{ .ConfirmationURL }}`).
4. Save.

### Step 5 — Confirm email must stay ON

**Authentication** → **Providers** → **Email** → **Confirm email** = **ON**.

### Step 6 — Site URL + redirect URLs (when you deploy)

**Authentication** → **URL Configuration**:

| Setting | Example |
|---------|---------|
| Site URL | `https://www.yourdomain.com` |
| Redirect URLs | `https://www.yourdomain.com/auth/callback`, `https://www.yourdomain.com/**`, `http://localhost:3000/**` |

### Step 7 — App env for production hosts

When you deploy, set:

- Customer front: `NEXT_PUBLIC_CUSTOMER_API_URL=https://api.yourdomain.com`
- Customer backend: `CORS_ORIGIN=https://www.yourdomain.com`
- Admin front: `NEXT_PUBLIC_ADMIN_API_URL=https://admin-api.yourdomain.com`
- Admin backend: `CORS_ORIGIN=https://admin.yourdomain.com`
- Same `SUPABASE_URL` / keys as now

### Step 8 — Test like a customer

1. Sign up on the site → check inbox for the **confirmation link**.
2. Click the link → you should land on `/auth/callback` then account/login.
3. Sign in with your password.

If mail fails: Resend → **Emails** / logs (bounce, domain not verified, bad API key).

### No domain yet?

You cannot send properly to arbitrary customers for free without a domain. Options:

1. Buy a cheap domain (~₹100–500/year) and do Steps 2–8, or  
2. Keep **Confirm email OFF** until you have a domain (weaker security — not recommended for live sales).

### Dev shortcut (local only)

**Confirm email OFF** → signup skips OTP. Turn it back **ON** before going live.

## Promote an admin

```sql
UPDATE public.profiles SET role = 'admin' WHERE email = 'your-admin@email.com';
```

## Admin: Customers & storage tools

1. In Supabase SQL Editor, run the full file:
   `database/migrations/admin_customer_tools.sql`
2. Open Admin → **Customers**
3. Top card shows DB size / free estimate (after SQL is applied)
4. Click **Manage** on a user → pick what to delete:
   - Addresses, cart, wishlist, orders, reviews
   - Clear profile fields (name / phone / avatar / email copy)
   - Or **Delete entire account** (type `DELETE` to confirm)

Without the SQL file, the page still works using row-count estimates.
