# Dynamic Category Management

## Overview
Admins manage permanent product classifications directly in **Admin → Categories** (`/categories`) and can also create new categories inline inside the **Add Product** and **Edit Product** forms without losing entered form state.

## Categories vs. Collections
- **Categories** (permanent classification): Earrings, Bangles, Rings, Necklaces, Chains.
- **Collections** (curated merchandising groups): New Arrivals, Best Sellers, Wedding Collection, Festive Collection, Everyday Wear.

Both appear clearly separated in customer navigation (`/categories` vs `/collections`). Existing URLs and associations are preserved.

## Effective Visibility Rule
Manual visibility is strictly separate from automatic empty-category hiding:

```
effective_visible = is_active AND is_visible AND NOT is_archived AND active_product_count > 0
```

- Adding a product to an **auto-hidden empty** category makes it appear automatically again if `is_visible = true`.
- Adding a product to a **manually hidden** (`is_visible = false`) category keeps it hidden.
- Enforced server-side on both `GET /api/categories` and `GET /api/categories/:slug` as well as `/api/discovery/category/:slug`.

## Safe Deletion & Archiving
- Default `DELETE /api/categories/:id?mode=archive` preserves historical associations.
- Hard delete (`?mode=delete`) is blocked (`409`) whenever products reference the category unless `?reassignTo=<uuid>` is explicitly provided.
