# Search Index Synchronization

Supabase PostgreSQL is always the source of truth.

## Outbox Architecture (`search_index_jobs`)
Whenever an admin creates/updates/deletes a product, edits category visibility, changes aliases, or edits synonyms:
- A deduplicated job is enqueued in `search_index_jobs` (using partial unique index `idx_search_jobs_pending_dedupe`).
- Product writes **never fail** if Typesense is temporarily down.
- Retries use exponential backoff (1m, 2m, 3m, 4m, up to 5 attempts before marking `failed`).
- Admins can monitor pending/failed jobs, run **Process Pending**, or trigger **Rebuild Full Index** from **Admin → Search & Aliases** (`/search`).
