# Shipment Lifecycle, NDR, RTO & Reverse Pickups

## Normalized Internal Statuses

Raw Delhivery values (`Status`, `StatusType`, `NSLCode`) are **always** preserved on `shipping_shipments` and `shipping_shipment_events`.

| Normalized Status | Meaning |
| --- | --- |
| `PENDING_RECONCILIATION` | Manifest API timed out — check Delhivery by `ref_ids` before retrying |
| `CREATED` | Internal draft reserved prior to calling Delhivery CMU |
| `MANIFESTED` | AWB issued by Delhivery, awaiting pickup |
| `PICKUP_PENDING` | Included in an active pickup request |
| `PICKED_UP` | Collected from warehouse |
| `NOT_PICKED` | Pickup attempt failed (eligible for `PICKUP_RESCHEDULE`) |
| `IN_TRANSIT` | Moving between hubs |
| `AT_DESTINATION_HUB` | Reached destination city hub |
| `OUT_FOR_DELIVERY` | With delivery executive |
| `DELIVERY_ATTEMPTED` | Failed delivery attempt (creates NDR record) |
| `DELIVERED` | Terminal forward delivery (for COD, moves financial state to `COLLECTION_PENDING` only) |
| `RTO_INITIATED` | Return to origin started |
| `RTO_IN_TRANSIT` | Returning to MGK warehouse |
| `RTO_DELIVERED` | Returned to warehouse — `rto_inspection_status` set to `pending` |
| `CANCELLED` | Terminal cancellation confirmed by Delhivery |
| `LOST` | Terminal lost shipment |
| `EXCEPTION` | Unmapped/manual review state |

## Monotonic Transition Policy

Implemented in `canTransitionShipmentStatus()`:
- Terminal states (`DELIVERED`, `RTO_DELIVERED`, `CANCELLED`, `LOST`) cannot be overwritten by delayed/out-of-order webhooks.
- `DELIVERY_ATTEMPTED` ↔ `OUT_FOR_DELIVERY` retries are allowed.
- `NOT_PICKED` → `PICKUP_PENDING` / `PICKED_UP` is allowed.
- `RTO_INITIATED` is allowed after `PICKED_UP`.

## NDR (Non-Delivery Report)

- Actions supported by Delhivery API: `RE-ATTEMPT`, `PICKUP_RESCHEDULE`.
- Action submission is **asynchronous**: returns a `upl_id`.
- Admins must click **Check UPL** (`GET /api/shipping/ndr/:id/upl-status`) to verify final outcome.

## RTO & Inventory Safety

- Returning shipments **never** automatically restore sellable inventory.
- Admin inspects received parcel via **Inspect RTO** (`POST /api/shipping/shipments/:id/rto-inspect`):
  - `restock: true` → calls `restore_confirmed_order_inventory(..., p_restock: true)`.
  - `restock: false` → records `damaged_no_restock` without incrementing sellable stock.

## RVP / QC 3.0 / Replacement

- Schema table `shipping_returns` supports `refund_rvp`, `replacement`, and `rto` with `qc_enabled`, `qc_questions`, and `qc_results`.
- Do not enable `rvp_qc_enabled` in `shipping_providers` until Delhivery activates RVP QC 3.0 on MGK Gold's account.
- Replacement shipments use `payment_mode = "REPL"`.
