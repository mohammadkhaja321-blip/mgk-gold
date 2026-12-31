import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CodFinancialState } from "./delhivery.types";

export interface RemittanceCsvRow {
  awb: string;
  orderNumber?: string;
  collectedAmountRupees: number;
  deductionAmountRupees?: number;
  netAmountRupees?: number;
  raw?: Record<string, string>;
}

export function rupeesToPaise(val: number | string | null | undefined): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/**
 * Parse a simple RFC-4180-compatible CSV remittance report safely (zero eval/SQL).
 * Accepts headers such as: awb/waybill, order_number/order_id, collected_amount/cod_amount, deductions, net_amount.
 */
export function parseRemittanceCsv(csvText: string): RemittanceCsvRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, "_"));
  const findCol = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

  const awbIdx = findCol(["awb", "waybill", "wbn", "tracking_number"]);
  const orderIdx = findCol(["order_number", "order_id", "order", "refnum"]);
  const colIdx = findCol(["collected_amount", "cod_amount", "amount_collected", "gross_amount", "amount"]);
  const dedIdx = findCol(["deductions", "deduction_amount", "courier_deductions", "charges", "fee"]);
  const netIdx = findCol(["net_amount", "net_settlement", "remitted_amount", "payout_amount"]);

  if (awbIdx < 0 || colIdx < 0) {
    throw new Error("CSV must include AWB/waybill and collected_amount/cod_amount columns.");
  }

  const rows: RemittanceCsvRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitRow(lines[i]);
    const awb = (cols[awbIdx] || "").trim();
    if (!awb) continue;
    const rawMap: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rawMap[h] = cols[idx] || "";
    });
    const collected = Number((cols[colIdx] || "0").replace(/[^0-9.-]/g, "")) || 0;
    const deduction = dedIdx >= 0 ? Number((cols[dedIdx] || "0").replace(/[^0-9.-]/g, "")) || 0 : 0;
    const net = netIdx >= 0
      ? Number((cols[netIdx] || "0").replace(/[^0-9.-]/g, "")) || 0
      : Math.max(0, collected - deduction);

    rows.push({
      awb,
      orderNumber: orderIdx >= 0 ? cols[orderIdx] : undefined,
      collectedAmountRupees: collected,
      deductionAmountRupees: deduction,
      netAmountRupees: net,
      raw: rawMap,
    });
  }
  return rows;
}

/**
 * Import a COD remittance batch using exact integer paise math.
 * Strictly deduplicates by remittance_reference and file SHA-256 hash.
 * Marks mismatches as DISCREPANCY instead of silently reconciling.
 */
export async function importCodRemittanceBatch(params: {
  supabase: SupabaseClient;
  remittanceReference: string;
  remittanceDate?: string;
  rows: RemittanceCsvRow[];
  rawContent?: string;
  actorId: string;
  notes?: string;
}) {
  const fileHash = params.rawContent
    ? crypto.createHash("sha256").update(params.rawContent).digest("hex")
    : crypto.createHash("sha256").update(JSON.stringify(params.rows)).digest("hex");

  const grossPaise = params.rows.reduce((s, r) => s + rupeesToPaise(r.collectedAmountRupees), 0);
  const deductionsPaise = params.rows.reduce((s, r) => s + rupeesToPaise(r.deductionAmountRupees ?? 0), 0);
  const netPaise = params.rows.reduce(
    (s, r) =>
      s +
      (r.netAmountRupees !== undefined
        ? rupeesToPaise(r.netAmountRupees)
        : Math.max(0, rupeesToPaise(r.collectedAmountRupees) - rupeesToPaise(r.deductionAmountRupees ?? 0))),
    0
  );

  const { data: batch, error: batchErr } = await params.supabase
    .from("cod_remittances")
    .insert({
      provider_code: "delhivery",
      remittance_reference: params.remittanceReference.trim(),
      import_file_hash: fileHash,
      remittance_date: params.remittanceDate || new Date().toISOString().slice(0, 10),
      gross_amount_paise: grossPaise,
      deductions_paise: deductionsPaise,
      net_amount_paise: netPaise,
      item_count: params.rows.length,
      bank_credit_status: "BANK_CREDIT_PENDING",
      imported_by: params.actorId,
      notes: params.notes || null,
    })
    .select("*")
    .single();

  if (batchErr) {
    if (batchErr.code === "23505") {
      throw new Error("This remittance reference or CSV file has already been imported.");
    }
    throw batchErr;
  }

  let matched = 0;
  let mismatched = 0;
  let unmatched = 0;

  for (const row of params.rows) {
    const collectedPaise = rupeesToPaise(row.collectedAmountRupees);
    const dedPaise = rupeesToPaise(row.deductionAmountRupees ?? 0);
    const itemNetPaise =
      row.netAmountRupees !== undefined
        ? rupeesToPaise(row.netAmountRupees)
        : Math.max(0, collectedPaise - dedPaise);

    const { data: collection } = await params.supabase
      .from("cod_collections")
      .select("*")
      .eq("awb", row.awb)
      .maybeSingle();

    let matchStatus: "matched" | "mismatch" | "unmatched" = "unmatched";
    let discrepancyReason: string | null = null;
    let expectedPaise: number | null = null;

    if (!collection) {
      unmatched += 1;
      discrepancyReason = `No cod_collections record found for AWB ${row.awb}`;
    } else {
      expectedPaise = Number(collection.expected_amount_paise || 0);
      const diffPaise = collectedPaise - expectedPaise;
      const nextState: CodFinancialState = diffPaise === 0 ? "REMITTED" : "DISCREPANCY";

      if (diffPaise === 0) {
        matchStatus = "matched";
        matched += 1;
      } else {
        matchStatus = "mismatch";
        mismatched += 1;
        discrepancyReason = `Expected ${expectedPaise} paise, remitted report shows ${collectedPaise} paise`;
      }

      await params.supabase
        .from("cod_collections")
        .update({
          financial_state: nextState,
          reported_collected_paise: collectedPaise,
          confirmed_collected_paise: diffPaise === 0 ? collectedPaise : collection.confirmed_collected_paise,
          courier_deductions_paise: dedPaise,
          net_settled_paise: itemNetPaise,
          discrepancy_paise: diffPaise,
          remittance_batch_id: batch.id,
          remittance_reference: batch.remittance_reference,
          settlement_date: batch.remittance_date,
        })
        .eq("id", collection.id);

      await params.supabase.from("cod_reconciliation_records").insert({
        cod_collection_id: collection.id,
        remittance_id: batch.id,
        previous_state: collection.financial_state,
        new_state: nextState,
        previous_amount_paise: collection.reported_collected_paise,
        new_amount_paise: collectedPaise,
        reason: discrepancyReason || `Imported via remittance ${batch.remittance_reference}`,
        actor_id: params.actorId,
      });
    }

    await params.supabase.from("cod_remittance_items").upsert(
      {
        remittance_id: batch.id,
        cod_collection_id: collection?.id || null,
        awb: row.awb,
        order_number: row.orderNumber || null,
        expected_amount_paise: expectedPaise,
        collected_amount_paise: collectedPaise,
        deduction_amount_paise: dedPaise,
        net_amount_paise: itemNetPaise,
        match_status: matchStatus,
        discrepancy_reason: discrepancyReason,
        raw_row: row.raw || null,
      },
      { onConflict: "remittance_id,awb" }
    );
  }

  return { batch, summary: { total: params.rows.length, matched, mismatched, unmatched } };
}
