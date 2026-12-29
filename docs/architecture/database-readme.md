# Shared Database

## Live project

- URL: `https://ogrrlaibgicvhhnlcetq.supabase.co`
- Tables already exist (including `subcategories`, `inventory`, `address_line1`, etc.)

## Which SQL to run

| File | Use when |
|------|----------|
| **`APPLY_EXISTING.sql`** | **Your case** — align + RLS + seed on existing DB |
| `schema.sql` | Empty project only (do not run on this project) |
| `rls.sql` / `seed.sql` | Older split scripts — superseded by APPLY_EXISTING |
| **`commerce_reservations.sql`** | Reviewed commerce hardening migration; apply only after staging validation and an approved live DB change |

## Live schema notes (vs early app drafts)

| Item | Live DB | App now |
|------|---------|---------|
| Address columns | `address_line1` / `address_line2` | Matched |
| Product image | add `cloudinary_image` via APPLY | Matched after apply |
| Subcategories | separate `subcategories` table | Supported (nullable FK) |
| Stock audit | add `inventory_log` via APPLY | Matched after apply |
| Stock rows | existing `inventory` table | Admin can use later |

## After APPLY_EXISTING.sql

Promote admin:

```sql
UPDATE public.profiles SET role = 'admin' WHERE email = 'you@example.com';
```

## Pending payment inventory reservations

`commerce_reservations.sql` adds atomic customer cart/order RPCs and reserves stock
when a Razorpay order is created. Unpaid reservations expire after 15 minutes.
The migration is not automatically applied by the application. Review and test
it against a staging database before applying it to the live project.

After applying it, schedule `public.expire_pending_razorpay_orders(1000)` to run
once per minute using Supabase Cron. Order creation also runs a bounded expiry
cleanup, but that is not a substitute for the scheduled job.

Configure Razorpay's `payment.captured` webhook to call
`/api/payments/webhook`, and set the matching `RAZORPAY_WEBHOOK_SECRET` on the
customer API. If a capture arrives after a reservation has expired, the API
logs a manual-reconciliation condition; configure operational monitoring and
refund/reconciliation procedures before accepting live payments.
