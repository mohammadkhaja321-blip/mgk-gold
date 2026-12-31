# Multilingual Search (EN, TE, HI, Hinglish, Tinglish)

## Key Fix
The legacy search tokenizer stripped non-ASCII characters (`[^a-z0-9]`), which erased Telugu and Hindi queries.
The new `normalizeSearchText()` uses Unicode property escapes:
```ts
input.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
```
This preserves Latin, Telugu (`జుంకాలు`, `జుంకా`, `గాజులు`, `హారం`, `కమ్మలు`, `వడ్డాణం`), and Devanagari (`झुमका`, `झुमके`, `चूड़ी`, `कंगन`, `हार`).

## Layered Strategy
1. Canonical product title & SKU
2. Admin-defined per-product multilingual aliases (`product_search_aliases`)
3. Global admin-managed synonym groups (`search_synonyms`) + starter jewellery dictionary
4. Safe Latin phonetic/transliteration variants (`jh↔j`, `ka↔ki↔ke`, `-lu` plural, repeated letters)
5. Category name, material, finish, tags & descriptions
