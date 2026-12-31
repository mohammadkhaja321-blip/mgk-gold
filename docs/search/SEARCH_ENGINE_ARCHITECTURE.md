# Search Engine Architecture

## Selected Primary Engine: Typesense
- **Why Typesense over Meilisearch:** Strong typo tolerance, built-in multi-way synonyms, Unicode script handling (Telugu & Devanagari), predictable relevance ranking, and simple managed hosting (**Typesense Cloud**).
- **Zero fragile ephemeral self-hosting:** Do **not** run Typesense on an ephemeral Render container filesystem. Use Typesense Cloud for production (or local Docker Compose during development).
- **Cost & Sizing:** Typesense Cloud offers small managed clusters suitable for growing catalogues; Supabase PostgreSQL remains the authoritative source of truth at all times.

## Graceful Dual-Mode Operation
1. **When `TYPESENSE_HOST` + `TYPESENSE_API_KEY` are configured:**
   - `admin-backend` initializes the `mgk_products` collection, syncs products/synonyms asynchronously via `search_index_jobs`.
2. **When unconfigured (local default):**
   - `customer-backend` uses the **multilingual PostgreSQL + alias + synonym engine** (`apps/customer-backend/src/routes/discovery.ts`) preserving English, Telugu (`\u0C00-\u0C7F`), and Devanagari (`\u0900-\u097F`) scripts.

## Environment Variables (Backend-Only — Never `NEXT_PUBLIC_*`)
```env
TYPESENSE_HOST=
TYPESENSE_PORT=443
TYPESENSE_PROTOCOL=https
TYPESENSE_API_KEY=
TYPESENSE_COLLECTION=mgk_products
```
