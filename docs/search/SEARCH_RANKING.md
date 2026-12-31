# Search Relevance Ranking

`scoreProductForQuery()` ranks visible products deterministically:

1. **Exact title match** (`+1000`)
2. **Exact alias match** (`+900`) — EN, TE, HI, Hinglish, Tinglish
3. **Exact SKU match** (`+850`)
4. **Strong partial title match** (`+600`) / **alias match** (`+500`)
5. **Token-level match** weighted by field: Title (`160`), Alias (`145`), Attributes/Tags (`90`), Category (`80`), Description (`35`)
6. **All-token match bonus** (`+120`)
7. **Mild tie-breakers:** in-stock (`+15`), featured (`+8`), review popularity (capped `+20`) — never overrides an exact match!

Search is **global across all visible categories** unless the customer explicitly activates `strict=true`.
