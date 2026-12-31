# Customer Product Discovery

## Category-First Browsing (`/category/[slug]`)
Clicking a category does **not** lock customers into that category. Every category page renders 4 strictly deduplicated sections:
1. **Selected Category Products** (prioritized first, with **Load More Products** pagination)
2. **Related Jewellery** (matching material, finish, tags, and price range from other categories)
3. **You May Also Like**
4. **Explore More Products** (remaining published catalogue)

Strict category filtering remains available when explicitly selected (`?category=<slug>&strict=true`), with a clear **Show all products** link.

## Structured Search Page (`/shop?search=...`)
Global search across all visible categories renders:
1. **Best Matches** (with Load More)
2. **Related Products**
3. **Similar Products You May Like**
4. **Explore More Products**

All product IDs are strictly deduplicated across sections, and `net_quantity*` / `partner_commission_*` are stripped server-side before returning to the browser.

## Autocomplete (`LiveSearch.tsx`)
- Debounced (`250ms`) calls to `GET /api/discovery/suggest?q=...`.
- Suggests visible categories, matching products (including alias matches), and related terms.
