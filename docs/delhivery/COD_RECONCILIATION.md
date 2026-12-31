# COD Collection, Remittance & Bank Reconciliation

## Golden Financial Rule

```
Delivered  ≠  COD Collected  ≠  Remitted  ≠  Bank Credited
```

All calculations use **exact integer paise (`BIGINT`)**. Floating-point math is prohibited.

## Financial States (`cod_collections.financial_state`)

1. `COD_EXPECTED` — Created when a COD shipment is manifested.
2. `COLLECTION_PENDING` — Set when the shipment scan reaches `DELIVERED`.
3. `COLLECTION_REPORTED` — Courier reports cash collected.
4. `COLLECTION_CONFIRMED` — Confirmed collected amount verified.
5. `REMITTANCE_PENDING` / `REMITTANCE_PROCESSING` — Awaiting payout batch.
6. `REMITTED` — Matched inside an imported Delhivery remittance CSV batch (`collected == expected`).
7. `BANK_CREDIT_PENDING` — Batch imported; awaiting bank statement UTR verification.
8. `BANK_CREDIT_VERIFIED` — Net bank credit matches batch `net_amount_paise` with UTR recorded.
9. `DISCREPANCY` — Any amount mismatch (never auto-closed).
10. `SETTLEMENT_FAILED` / `UNDER_REVIEW` — Manual investigation required.

## Remittance CSV Import

In **Admin → Shipping & Logistics → COD & Bank**:
- Upload/paste Delhivery's remittance CSV with columns: `awb` (or `waybill`), `collected_amount` (or `cod_amount`), plus optional `order_number`, `deductions`, `net_amount`.
- Batches are deduplicated by both `remittance_reference` and SHA-256 content hash (`import_file_hash`).
- Mismatches automatically flag `match_status = 'mismatch'` and `financial_state = 'DISCREPANCY'`.

## Audit Protection

PostgreSQL triggers (`trg_no_delete_cod_reconciliation`, `trg_no_delete_cod_remittances`) block hard deletion of remittance batches and reconciliation audit entries.
