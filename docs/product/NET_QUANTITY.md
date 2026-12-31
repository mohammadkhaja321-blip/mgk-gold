# Admin-Only Product Net Quantity

## Business Separation

MGK Gold Covering tracks **four distinct quantities** that must never be conflated:

| Field | Table | Purpose | Visible to Customers? |
| --- | --- | --- | --- |
| `net_quantity`, `net_quantity_unit`, `net_quantity_unit_custom` | `products` | Internal product specification (grams, kg, pcs, pair, set, ml, L, or custom) | **NO — NEVER** |
| `weight` | `products` | Optional storefront display spec text | Yes |
| `stock_quantity` | `products` | Inventory sellable units (protected by reservations) | Yes (availability) |
| `actual_weight_grams`, `length_cm`, `breadth_cm`, `height_cm` | `shipping_shipments` | Packed parcel weight & dimensions for courier billing | No (internal logistics) |

## Allowed Units

- `g` (gram)
- `kg` (kilogram)
- `pcs` (piece)
- `pair`
- `set`
- `ml` (millilitre)
- `L` (litre)
- `other` (requires non-empty `net_quantity_unit_custom`)

Values are `NUMERIC(12,3)`, nullable (existing products keep working), non-negative (`>= 0`), and validated up to 3 decimal places in Zod and PostgreSQL.

## Privacy Enforcement

- Enforced server-side in `apps/customer-backend/src/lib/serializers.ts` (`stripAdminProductFields` / `sanitizeOrderForCustomer`).
- Applied inside `enrichProductStock()` (used by `/api/products`, `/api/collections`, `/api/cart`, `/api/wishlist`) and inside `/api/orders` responses.
- Also strips partner commission override fields (`partner_commission_type`, `partner_commission_percentage`, `partner_commission_updated_at`) from customer payloads.
- Admin endpoints (`apps/admin-backend/src/routes/products.ts`) require `requireAdmin` and return/accept the full net quantity fields.
