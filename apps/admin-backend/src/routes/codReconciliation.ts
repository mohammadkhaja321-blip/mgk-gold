import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import { importCodRemittanceBatch, parseRemittanceCsv, rupeesToPaise } from "../lib/delhivery";

const router = Router();

function isMissingCodSchemaError(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /does not exist|schema cache/i.test(err.message || "")
  );
}

router.get("/summary", requireAdmin, async (_req, res) => {
  try {
    const supabase = createServiceClient();
    const [colRes, remRes, shipRes] = await Promise.all([
      supabase.from("cod_collections").select("*"),
      supabase.from("cod_remittances").select("*"),
      supabase.from("shipping_shipments").select("rto_charge_paise, reverse_charge_paise"),
    ]);

    if (colRes.error && isMissingCodSchemaError(colRes.error)) {
      return res.json({ schemaMissing: true, summary: null });
    }

    const cols = colRes.data || [];
    const rems = remRes.data || [];
    const ships = shipRes.data || [];

    const sum = (arr: typeof cols, fn: (r: (typeof cols)[number]) => number) =>
      arr.reduce((acc, r) => acc + fn(r), 0);

    const totalExpectedPaise = sum(cols, (r) => Number(r.expected_amount_paise || 0));
    const totalReportedPaise = sum(cols, (r) => Number(r.reported_collected_paise || 0));
    const totalRemittancePendingPaise = sum(
      cols.filter((r) => ["COD_EXPECTED", "COLLECTION_PENDING", "COLLECTION_REPORTED", "COLLECTION_CONFIRMED", "REMITTANCE_PENDING", "REMITTANCE_PROCESSING"].includes(r.financial_state)),
      (r) => Number(r.expected_amount_paise || 0)
    );
    const totalRemittedPaise = sum(
      cols.filter((r) => ["REMITTED", "BANK_CREDIT_PENDING", "BANK_CREDIT_VERIFIED"].includes(r.financial_state)),
      (r) => Number(r.net_settled_paise ?? r.reported_collected_paise ?? 0)
    );
    const totalBankVerifiedPaise = sum(
      cols.filter((r) => r.financial_state === "BANK_CREDIT_VERIFIED"),
      (r) => Number(r.net_settled_paise ?? r.confirmed_collected_paise ?? 0)
    );
    const totalDeductionsPaise = sum(rems, (r) => Number(r.deductions_paise || 0));
    const discrepancyCount = cols.filter((r) => r.financial_state === "DISCREPANCY").length;
    const totalDiscrepancyPaise = sum(
      cols.filter((r) => r.financial_state === "DISCREPANCY"),
      (r) => Math.abs(Number(r.discrepancy_paise || 0))
    );
    const totalRtoChargesPaise = ships.reduce((s, r) => s + Number(r.rto_charge_paise || 0), 0);

    return res.json({
      schemaMissing: false,
      summary: {
        totalDeliveredCount: cols.filter((r) => r.financial_state !== "COD_EXPECTED").length,
        totalExpectedPaise,
        totalReportedPaise,
        totalRemittancePendingPaise,
        totalRemittedPaise,
        totalBankVerifiedPaise,
        totalOutstandingPaise: Math.max(0, totalExpectedPaise - totalBankVerifiedPaise),
        totalDeductionsPaise,
        discrepancyCount,
        totalDiscrepancyPaise,
        totalRtoChargesPaise,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load COD summary" });
  }
});

router.get("/collections", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const state = req.query.state ? String(req.query.state) : "";
    const awb = req.query.awb ? String(req.query.awb).trim() : "";

    let query = supabase
      .from("cod_collections")
      .select("*, order:orders(order_number, status, total), shipment:shipping_shipments(status, delivered_at)")
      .order("created_at", { ascending: false })
      .limit(200);

    if (state) query = query.eq("financial_state", state);
    if (awb) query = query.ilike("awb", `%${awb}%`);

    const { data, error } = await query;
    if (error) {
      if (isMissingCodSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load COD collections" });
  }
});

router.get("/remittances", requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await createServiceClient()
      .from("cod_remittances")
      .select("*, items:cod_remittance_items(*)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingCodSchemaError(error)) return res.json({ data: [], schemaMissing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load remittances" });
  }
});

router.post("/remittances/import", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        remittanceReference: z.string().trim().min(2).max(120),
        remittanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        csvText: z.string().min(10),
        notes: z.string().max(400).optional(),
      })
      .parse(req.body);

    const rows = parseRemittanceCsv(body.csvText);
    if (rows.length === 0) {
      return res.status(400).json({ error: "No valid remittance rows found in CSV." });
    }

    const result = await importCodRemittanceBatch({
      supabase: createServiceClient(),
      remittanceReference: body.remittanceReference,
      remittanceDate: body.remittanceDate,
      rows,
      rawContent: body.csvText,
      actorId: req.user!.id,
      notes: body.notes,
    });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    res.status(400).json({ error: err instanceof Error ? err.message : "Remittance import failed" });
  }
});

router.post("/remittances/:id/verify-bank", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        bankTransactionReference: z.string().trim().min(3).max(120),
        bankCreditedAmountRupees: z.number().min(0),
        notes: z.string().max(400).optional(),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const { data: rem } = await supabase
      .from("cod_remittances")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!rem) return res.status(404).json({ error: "Remittance batch not found" });

    const creditedPaise = rupeesToPaise(body.bankCreditedAmountRupees);
    const expectedNetPaise = Number(rem.net_amount_paise || 0);
    const nextStatus = creditedPaise === expectedNetPaise ? "BANK_CREDIT_VERIFIED" : "DISCREPANCY";

    const { data: updated } = await supabase
      .from("cod_remittances")
      .update({
        bank_credit_status: nextStatus,
        bank_transaction_reference: body.bankTransactionReference,
        bank_credited_amount_paise: creditedPaise,
        bank_credited_at: new Date().toISOString(),
        verified_by: req.user!.id,
        notes: body.notes || rem.notes,
      })
      .eq("id", rem.id)
      .select("*")
      .single();

    if (nextStatus === "BANK_CREDIT_VERIFIED") {
      const { data: linked } = await supabase
        .from("cod_collections")
        .select("id, financial_state")
        .eq("remittance_batch_id", rem.id);
      for (const col of linked || []) {
        await supabase
          .from("cod_collections")
          .update({
            financial_state: "BANK_CREDIT_VERIFIED",
            bank_transaction_reference: body.bankTransactionReference,
          })
          .eq("id", col.id);
        await supabase.from("cod_reconciliation_records").insert({
          cod_collection_id: col.id,
          remittance_id: rem.id,
          previous_state: col.financial_state,
          new_state: "BANK_CREDIT_VERIFIED",
          bank_reference: body.bankTransactionReference,
          reason: body.notes || "Bank credit matched remittance batch",
          actor_id: req.user!.id,
        });
      }
    }

    res.json(updated);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    res.status(500).json({ error: err instanceof Error ? err.message : "Bank verification failed" });
  }
});

router.patch("/collections/:id/reconcile", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        financialState: z.enum([
          "COLLECTION_PENDING",
          "COLLECTION_REPORTED",
          "COLLECTION_CONFIRMED",
          "REMITTANCE_PENDING",
          "REMITTANCE_PROCESSING",
          "REMITTED",
          "BANK_CREDIT_PENDING",
          "BANK_CREDIT_VERIFIED",
          "DISCREPANCY",
          "SETTLEMENT_FAILED",
          "UNDER_REVIEW",
        ]),
        bankReference: z.string().max(120).optional(),
        reason: z.string().min(4).max(300),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const { data: col } = await supabase
      .from("cod_collections")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (!col) return res.status(404).json({ error: "COD collection record not found" });

    const { data: updated } = await supabase
      .from("cod_collections")
      .update({
        financial_state: body.financialState,
        ...(body.bankReference ? { bank_transaction_reference: body.bankReference } : {}),
        notes: body.reason,
      })
      .eq("id", col.id)
      .select("*")
      .single();

    await supabase.from("cod_reconciliation_records").insert({
      cod_collection_id: col.id,
      previous_state: col.financial_state,
      new_state: body.financialState,
      bank_reference: body.bankReference || null,
      reason: body.reason,
      actor_id: req.user!.id,
    });

    res.json(updated);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    res.status(500).json({ error: err instanceof Error ? err.message : "Reconciliation update failed" });
  }
});

router.get("/export.csv", requireAdmin, async (_req, res) => {
  try {
    const { data, error } = await createServiceClient()
      .from("cod_collections")
      .select("*, order:orders(order_number)")
      .order("created_at", { ascending: false });
    if (error) return res.status(500).json({ error: error.message });

    const escape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = [
      "order_number",
      "awb",
      "financial_state",
      "expected_rupees",
      "reported_collected_rupees",
      "deductions_rupees",
      "net_settled_rupees",
      "discrepancy_rupees",
      "remittance_reference",
      "bank_transaction_reference",
      "settlement_date",
    ].join(",");

    const rows = (data || []).map((r) => {
      const ord = (r.order as { order_number?: string } | null)?.order_number || "";
      return [
        ord,
        r.awb || "",
        r.financial_state,
        (Number(r.expected_amount_paise || 0) / 100).toFixed(2),
        r.reported_collected_paise != null ? (Number(r.reported_collected_paise) / 100).toFixed(2) : "",
        (Number(r.courier_deductions_paise || 0) / 100).toFixed(2),
        r.net_settled_paise != null ? (Number(r.net_settled_paise) / 100).toFixed(2) : "",
        (Number(r.discrepancy_paise || 0) / 100).toFixed(2),
        r.remittance_reference || "",
        r.bank_transaction_reference || "",
        r.settlement_date || "",
      ]
        .map(escape)
        .join(",");
    });

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="mgk-cod-reconciliation.csv"');
    res.send([header, ...rows].join("\n"));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "CSV export failed" });
  }
});

export default router;
