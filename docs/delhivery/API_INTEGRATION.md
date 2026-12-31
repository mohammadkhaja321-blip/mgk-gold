# Delhivery B2C API Integration Map

All modules reside in `apps/admin-backend/src/lib/delhivery/`:

| Module | Official Delhivery B2C Endpoint | Method | Retryable | Notes |
| --- | --- | --- | --- | --- |
| `delhivery.serviceability.ts` | `/c/api/pin-codes/json/?filter_codes=<PIN>` | GET | Yes | Cached 6h in `shipping_rate_quotes` |
| `delhivery.tat.ts` | `/api/dc/expected_tat` | GET | Yes | Returns `estimatedDays` & date; cached 6h |
| `delhivery.waybill.ts` | `/waybill/api/fetch/json/` · `/waybill/api/bulk/json/` | GET | No | Optional pre-fetch for MPS |
| `delhivery.warehouse.ts` | `/api/backend/clientwarehouse/create/` · `/edit/` | POST | No | Exact name match required |
| `delhivery.shipping-cost.ts` | `/api/kinko/v1/invoice/charges/.json` | GET | Yes | Chargeable wt = `max(actual, L×B×H/5)` |
| `delhivery.shipment.ts` | `/api/cmu/create.json` | POST | **No** | `format=json&data=<encoded JSON>`; timeout → `PENDING_RECONCILIATION` |
| `delhivery.shipment.ts` | `/api/p/edit` | POST | No | Updates & cancellation (`cancellation: "true"`) |
| `delhivery.shipment.ts` | `/api/rest/ewaybill/<AWB>/` | PUT | No | E-waybill update |
| `delhivery.tracking.ts` | `/api/v1/packages/json/` | GET | Yes | Up to 50 AWBs per call |
| `delhivery.label.ts` | `/api/p/packing_slip` | GET | Yes | PDF label (`4R` or `A4`); no fake local fallback |
| `delhivery.pickup.ts` | `/fm/request/new/` | POST | No | Batched pickup request per warehouse + date |
| `delhivery.ndr.ts` | `/api/p/update` · `/api/cmu/get_upl_status/<UPL_ID>` | POST / GET | No / Yes | Async UPL — must poll status |
| `delhivery.documents.ts` | `/api/rest/FetchProformaDocument` | GET | Yes | `SIGNATURE_URL`, `RVP_QC_IMAGE`, `EPOD`, `SELLER_RETURN_IMAGE` |

## Base URLs

- **Staging:** `https://staging-express.delhivery.com`
- **Production:** `https://track.delhivery.com`

## Authentication Header

```http
Authorization: Token <DELHIVERY_API_TOKEN>
```

Tokens are sanitized out of all error messages and logs via `sanitizeSecret()`.

## New Internal Application APIs

### Admin Backend (`apps/admin-backend`)
- `GET /api/shipping/status`, `PATCH /api/shipping/settings`, `GET /api/shipping/overview`
- `GET /api/shipping/pending-orders`
- `GET /api/shipping/serviceability`, `GET /api/shipping/tat`, `POST /api/shipping/quote`
- `POST /api/shipping/waybills/fetch`
- `GET/POST /api/shipping/warehouses`, `PATCH /api/shipping/warehouses/:id`
- `GET/POST /api/shipping/shipments`, `GET/PATCH /api/shipping/shipments/:id`
- `POST /api/shipping/shipments/:id/cancel`, `PUT /api/shipping/shipments/:id/ewaybill`
- `POST /api/shipping/shipments/:id/label`, `POST /api/shipping/shipments/:id/documents/fetch`
- `POST /api/shipping/shipments/:id/sync-tracking`, `POST /api/shipping/shipments/:id/rto-inspect`
- `GET/POST /api/shipping/pickups`
- `GET /api/shipping/ndr`, `POST /api/shipping/ndr/:id/action`, `GET /api/shipping/ndr/:id/upl-status`
- `GET /api/shipping/returns`
- `GET /api/shipping/webhooks/logs`, `POST /api/shipping/webhooks/logs/:id/retry`
- `GET /api/cod/summary`, `GET /api/cod/collections`, `GET /api/cod/remittances`
- `POST /api/cod/remittances/import`, `POST /api/cod/remittances/:id/verify-bank`
- `PATCH /api/cod/collections/:id/reconcile`, `GET /api/cod/export.csv`
- `POST /api/webhooks/delhivery/scan`, `POST /api/webhooks/delhivery/document`
- `GET /api/internal/shipping/serviceability`, `/tat`, `/track/:orderId` (`x-internal-service-key` required)

### Customer Backend (`apps/customer-backend`)
- `GET /api/shipping/serviceability?pincode=XXXXXX`
- `GET /api/shipping/tat?destinationPincode=XXXXXX&mode=Surface`
- `GET /api/shipping/track/:orderId` (authenticated owner-only)
