import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

const settingsSchema = z.object({
  default_commission_rate: z.number().min(0).max(100),
  sales_commission_type: z.enum(["percentage", "fixed"]),
  sales_fixed_commission_amount: z.number().min(0),
  visit_commission_amount: z.number().min(0),
  order_commission_amount: z.number().min(0),
  minimum_withdrawal: z.number().min(0),
  attribution_window_days: z.number().int().positive(),
  allow_self_purchase: z.boolean(),
});

function code(prefix: string) {
  return `${prefix}${randomBytes(6).toString("base64url").replace(/[-_]/g, "X").toUpperCase().slice(0, 10)}`;
}

router.get("/settings", requireAdmin, async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient().from("partner_settings").select("*").eq("id", true).maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data || { id: true, default_commission_rate: 10, sales_commission_type: "percentage", sales_fixed_commission_amount: 0, visit_commission_amount: 0, order_commission_amount: 0, minimum_withdrawal: 100, attribution_window_days: 30, allow_self_purchase: false });
  } catch (err) { next(err); }
});

router.patch("/settings", requireAdmin, async (req, res, next) => {
  try {
    const body = settingsSchema.parse(req.body);
    const { data, error } = await createServiceClient().from("partner_settings").upsert({ id: true, ...body }, { onConflict: "id" }).select().single();
    if (error) return res.status(400).json({ error: error.message });
    res.json(data);
  } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() }); next(err); }
});

router.get("/applications", requireAdmin, async (req, res, next) => {
  try {
    const service = createServiceClient();
    let query = service.from("partner_applications").select("*").order("submitted_at", { ascending: false });
    if (req.query.status) query = query.eq("status", String(req.query.status));
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) { next(err); }
});

router.get("/withdrawals", requireAdmin, async (_req, res, next) => {
  try {
    const { data, error } = await createServiceClient()
      .from("partner_withdrawals")
      .select("*, partner:partners(id, partner_code, referral_code, user_id)")
      .order("requested_at", { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) { next(err); }
});

router.get("/", requireAdmin, async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: partners, error } = await service.from("partners").select("*").order("created_at", { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    const rows = await Promise.all((partners || []).map(async (partner) => {
      const [{ count: visits }, { count: orders }, { count: sales }, { data: salesOrders }, { data: settings }, { data: commissions }, { data: ledger }, { data: paymentDetails }] = await Promise.all([
        service.from("partner_referrals").select("id", { count: "exact", head: true }).eq("partner_id", partner.id),
        service.from("orders").select("id", { count: "exact", head: true }).eq("partner_id", partner.id),
        service.from("orders").select("id", { count: "exact", head: true }).eq("partner_id", partner.id).eq("status", "delivered").eq("payment_status", "paid"),
        service.from("orders").select("subtotal, discount").eq("partner_id", partner.id).eq("status", "delivered").eq("payment_status", "paid"),
        service.from("partner_settings").select("visit_commission_amount, order_commission_amount").eq("id", true).maybeSingle(),
        service.from("partner_commissions").select("status, commission_amount, eligible_amount").eq("partner_id", partner.id),
        service.from("partner_commission_ledger").select("entry_type, amount, description, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false }),
        service.from("partner_payment_details").select("account_holder_name, bank_account_number, ifsc, upi_id, verification_status").eq("partner_id", partner.id).maybeSingle(),
      ]);
      const [{ data: referralRows }, { data: orderRows }] = await Promise.all([service.from("partner_referrals").select("id").eq("partner_id", partner.id), service.from("orders").select("id").eq("partner_id", partner.id)]);
      if (Number(settings?.visit_commission_amount || 0) > 0) await Promise.all((referralRows || []).map((referral) => service.from("partner_commission_ledger").upsert({ partner_id: partner.id, entry_type: "visit_commission", amount: Number(settings!.visit_commission_amount), description: "Partner referral visit commission", source_key: `visit:${referral.id}` }, { onConflict: "source_key" })));
      if (Number(settings?.order_commission_amount || 0) > 0) await Promise.all((orderRows || []).map((order) => service.from("partner_commission_ledger").upsert({ partner_id: partner.id, entry_type: "order_commission", amount: Number(settings!.order_commission_amount), description: "Partner referred order commission", source_key: `order:${order.id}` }, { onConflict: "source_key" })));
      const { data: effectiveLedger } = await service.from("partner_commission_ledger").select("entry_type, amount, description, created_at").eq("partner_id", partner.id);
      const ledgerRows = effectiveLedger || ledger || [];
      return { ...partner, visits: visits || 0, orders: orders || 0, sales: sales || 0, salesAmount: (salesOrders || []).reduce((sum, order) => sum + Math.max(0, Number(order.subtotal) - Number(order.discount || 0)), 0), pendingCommission: (commissions || []).filter((c) => c.status === "pending").reduce((s, c) => s + Number(c.commission_amount), 0), availableCommission: ledgerRows.reduce((s, c) => s + Number(c.amount), 0), visitEarnings: ledgerRows.filter((e) => e.entry_type === "visit_commission").reduce((s, e) => s + Number(e.amount), 0), orderEarnings: ledgerRows.filter((e) => e.entry_type === "order_commission").reduce((s, e) => s + Number(e.amount), 0), salesEarnings: (commissions || []).filter((c) => ["available", "paid"].includes(c.status)).reduce((s, c) => s + Number(c.commission_amount), 0), ledger: ledgerRows, paymentDetails: paymentDetails || null };
    }));
    res.json({ data: rows });
  } catch (err) { next(err); }
});

router.patch("/applications/:id", requireAdmin, async (req, res, next) => {
  try {
    const body = z.object({ status: z.enum(["approved", "rejected", "suspended", "deactivated"]), comment: z.string().max(1000).optional(), commission_rate: z.number().min(0).max(100).optional() }).parse(req.body);
    const service = createServiceClient();
    const { data: application, error: applicationError } = await service.from("partner_applications").select("*").eq("id", req.params.id).maybeSingle();
    if (applicationError) return res.status(500).json({ error: applicationError.message });
    if (!application) return res.status(404).json({ error: "Application not found" });
    const { error: updateError } = await service.from("partner_applications").update({ status: body.status, admin_comment: body.comment || null, reviewed_by: req.user!.id, reviewed_at: new Date().toISOString() }).eq("id", application.id);
    if (updateError) return res.status(400).json({ error: updateError.message });
    if (body.status === "approved") {
      const { data: settings } = await service.from("partner_settings").select("default_commission_rate").eq("id", true).maybeSingle();
      const { data: partner, error } = await service.from("partners").upsert({ user_id: application.user_id, application_id: application.id, partner_code: code("MGK-P-"), referral_code: code("MGK"), status: "approved", commission_rate: body.commission_rate ?? settings?.default_commission_rate ?? 10 }, { onConflict: "user_id" }).select().single();
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ application: { ...application, status: body.status }, partner });
    }
    if (["suspended", "deactivated"].includes(body.status)) await service.from("partners").update({ status: body.status }).eq("user_id", application.user_id);
    res.json({ ok: true });
  } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() }); next(err); }
});

router.patch("/withdrawals/:id", requireAdmin, async (req, res, next) => {
  try {
    const body = z.object({ status: z.enum(["accepted", "processing", "credited", "rejected"]), admin_comment: z.string().max(1000).optional(), transaction_reference: z.string().max(120).optional() }).parse(req.body);
    const service = createServiceClient();
    const previousStatuses = body.status === "accepted" ? ["pending"] : body.status === "processing" ? ["accepted"] : ["processing"];
    const { data: withdrawal, error } = await service.from("partner_withdrawals").update({ ...body, processed_by: req.user!.id, processed_at: ["credited", "rejected"].includes(body.status) ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq("id", req.params.id).in("status", previousStatuses).select().maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!withdrawal) return res.status(409).json({ error: "Invalid withdrawal status transition" });
    if (body.status === "rejected") await service.from("partner_commission_ledger").insert({ partner_id: withdrawal.partner_id, withdrawal_id: withdrawal.id, entry_type: "withdrawal_cancelled", amount: Number(withdrawal.request_amount), description: "Withdrawal rejected and balance restored", created_by: req.user!.id });
    res.json(withdrawal);
  } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() }); next(err); }
});

export default router;