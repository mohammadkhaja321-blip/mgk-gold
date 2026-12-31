# Search Index Sync — Operations & Troubleshooting

See also [SEARCH_ADMIN_GUIDE.md](./SEARCH_ADMIN_GUIDE.md).

## APIs (`apps/admin-backend`)
- `GET /api/search/status` — active engine, pending/failed job counts, settings
- `PATCH /api/search/settings` — autocomplete & typo-tolerance toggles
- `POST /api/search/reindex` — single product (`{ productId }`) or full catalog rebuild
- `GET /api/search/jobs`, `POST /api/search/jobs/process` — inspect & retry outbox jobs
- `GET/POST /api/search/products/:productId/aliases`, `DELETE /api/search/aliases/:aliasId`
- `GET/POST /api/search/synonyms`, `PATCH/DELETE /api/search/synonyms/:id`
- `GET /api/search/analytics` — top queries & zero-result queries (no PII stored)
