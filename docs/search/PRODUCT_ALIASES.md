# Product Aliases & Search Keywords

Admins manage alternate search names per product directly on **Admin → Products → Edit Product → Search Aliases & Multilingual Keywords**.

## Supported Languages & Types
- **Languages:** `en` (English), `te` (Telugu), `hi` (Hindi), `hinglish`, `tinglish`, `other`.
- **Types:** `alternate_name`, `spelling`, `regional`, `phrase`, `misspelling`.

## Privacy & Indexing Rules
- Aliases are **never** rendered as public content on product detail pages.
- Duplicate normalized aliases on the same product are blocked by `UNIQUE (product_id, normalized_alias)`.
- Adding or deleting an alias automatically enqueues a `search_index_jobs` upsert so product updates never fail if Typesense is unreachable.
- Unpublished/hidden products cannot surface through aliases because customer endpoints enforce visibility on every query.
