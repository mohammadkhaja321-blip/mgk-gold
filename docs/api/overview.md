# API Overview

Detailed legacy route references are preserved in:
- [`customer-readme.md`](customer-readme.md)
- [`admin-readme.md`](admin-readme.md)

## Customer Backend (`:4000`)

- `GET /health`
- `POST /api/auth/send-otp`, `POST /api/auth/verify-otp`, `GET/PATCH /api/auth/me`
- `GET /api/products`, `GET /api/products/slug/:slug`, `GET /api/products/:id` (returns `total_stock`, `reserved_stock`, `available_stock`)
- `GET /api/categories`, `GET /api/collections`
- `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:itemId`, `DELETE /api/cart/items/:itemId`
- `GET /api/wishlist`, `POST /api/wishlist/toggle`
- `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders` (atomic reservation + `idempotencyKey`), `POST /api/orders/:id/cancel`
- `POST /api/payments/create-order`, `POST /api/payments/verify`, `POST /api/payments/failed`, `POST /api/payments/webhook`
- `CRUD /api/addresses`, `GET /api/payment-settings/razorpay`, `/api/partners/*`

## Admin Backend (`:4100` — requires `admin` or `manager` role)

- `GET /health`
- `POST /api/auth/login`, `GET /api/auth/me`
- `GET /api/dashboard` (includes `lowStockCount`, `outOfStockCount`, `activeReservationsCount`)
- `GET/POST/PATCH/DELETE /api/products`, `GET/PUT /api/products/:id/media`
- `POST /api/upload`, `POST /api/upload/batch`, `POST /api/upload/signature`, `DELETE /api/upload`
- `GET /api/inventory`, `POST /api/inventory/adjust`, `GET /api/inventory/log`
- `GET /api/inventory/reservations`, `POST /api/inventory/reservations/expire`, `POST /api/inventory/reservations/:orderId/release`
- `GET /api/orders`, `GET /api/orders/:id`, `PATCH /api/orders/:id/status` (supports `restock` flag for returns)
- `GET/POST/PATCH/DELETE /api/categories`, `/api/collections`, `/api/customers`, `/api/payment-settings`, `/api/partners`
