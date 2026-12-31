# Admin Guide — Shipping & Logistics

Open **Admin Dashboard → Shipping & Logistics** (`/shipping`).

## Daily Order Dispatch Workflow

1. **Pending Approval tab:** Review every order awaiting dispatch. Confirm the customer address, PIN code, and payment status (unpaid Razorpay orders are blocked automatically).
2. Click **Approve & Manifest** → select pickup warehouse, shipping mode (`Surface` / `Express`), **actual packed parcel weight (grams)**, and packed box `L × B × H (cm)`. Do **not** enter product net quantity as parcel weight.
3. Click **Confirm & Manifest**. Delhivery issues the AWB (saved on the shipment).
4. **Shipments tab:** Click **Label** to fetch and open the official Delhivery PDF packing slip (`4R` or `A4`). Print and paste on the parcel.
5. **Pickups tab:** Select all ready `MANIFESTED` parcels, choose date/time, and submit **one batched pickup request** (skipped if Delhivery auto-pickup is enabled for your account).
6. **NDR tab:** For failed deliveries, review the NSL reason and submit an eligible **Re-attempt**, then click **Check UPL** to verify Delhivery processed the async request.
7. **RTO inspection:** When a returned parcel arrives physically at MGK Gold, click **Inspect RTO** in the **Shipments** tab. Choose **OK (Restock)** only if the jewellery passed quality inspection.
8. **COD & Bank tab:**
   - Import Delhivery's remittance CSV with its unique batch reference.
   - Review any flagged `DISCREPANCY` rows.
   - Once funds appear in MGK Gold's bank statement, click **Match Bank Credit** and record the UTR and exact credited amount.
