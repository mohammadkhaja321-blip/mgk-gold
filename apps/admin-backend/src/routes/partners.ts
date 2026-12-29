import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import { isMissingCommissionSchemaError, resolveProductCommission } from "../lib/commissions";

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

router.get("/withdrawals", requireAdmin, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const statusFilter = req.query.status ? String(req.query.status) : "";
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : "";

    let query = service
      .from("partner_withdrawals")
      .select("*, partner:partners(id, partner_code, referral_code, user_id, status)")
      .order("requested_at", { ascending: false })
      .limit(300);

    if (statusFilter && statusFilter !== "all") {
      query = query.eq("status", statusFilter);
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });

    const rows = data || [];
    const partnerIds = Array.from(new Set(rows.map((w) => w.partner_id)));
    const userIds = Array.from(
      new Set(
        rows
          .map((w) => (w.partner as { user_id?: string } | null)?.user_id)
          .filter(Boolean) as string[]
      )
    );

    const [profilesRes, paymentRes, auditRes] = await Promise.all([
      userIds.length
        ? service.from("profiles").select("id, full_name, email, phone").in("id", userIds)
        : Promise.resolve({ data: [] }),
      partnerIds.length
        ? service.from("partner_payment_details").select("*").in("partner_id", partnerIds)
        : Promise.resolve({ data: [] }),
      rows.length
        ? service
            .from("partner_audit_logs")
            .select("*")
            .eq("entity_type", "withdrawal")
            .in("entity_id", rows.map((r) => r.id))
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);

    const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p]));
    const payMap = new Map((paymentRes.data || []).map((p) => [p.partner_id, p]));
    const auditMap = new Map<string, Array<Record<string, unknown>>>();
    for (const log of (auditRes as { data?: Array<Record<string, unknown>> | null }).data || []) {
      const eid = String(log.entity_id || "");
      const list = auditMap.get(eid) || [];
      list.push(log);
      auditMap.set(eid, list);
    }

    const enriched = rows
      .map((w) => {
        const partner = w.partner as { id: string; partner_code: string; referral_code: string; user_id: string } | null;
        const prof = partner?.user_id ? profileMap.get(partner.user_id) || null : null;
        return {
          ...w,
          partner_profile: prof,
          payment_details: payMap.get(w.partner_id) || null,
          audit_history: auditMap.get(w.id) || [],
        };
      })
      .filter((w) => {
        if (!search) return true;
        const hay = [
          w.id,
          w.transaction_reference,
          (w.partner as { partner_code?: string } | null)?.partner_code,
          w.partner_profile?.full_name,
          w.partner_profile?.email,
          w.partner_profile?.phone,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(search);
      });

    res.json({ data: enriched });
  } catch (err) {
    next(err);
  }
});

router.get("/commission-report", requireAdmin, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const fromIso = req.query.from ? new Date(String(req.query.from)).toISOString() : null;
    const toIso = req.query.to ? new Date(String(req.query.to)).toISOString() : null;

    const [settingsRes, customProdsRes, commsRes, itemsRes, partnersRes] = await Promise.all([
      service
        .from("partner_settings")
        .select("default_commission_rate, sales_commission_type, sales_fixed_commission_amount")
        .eq("id", true)
        .maybeSingle(),
      service
        .from("products")
        .select("id, name, sku, price, partner_commission_type, partner_commission_percentage, partner_commission_updated_at, is_active")
        .eq("partner_commission_type", "custom")
        .order("updated_at", { ascending: false }),
      (() => {
        let q = service
          .from("partner_commissions")
          .select("id, partner_id, order_id, eligible_amount, commission_rate, commission_amount, status, created_at");
        if (fromIso) q = q.gte("created_at", fromIso);
        if (toIso) q = q.lte("created_at", toIso);
        return q.order("created_at", { ascending: false }).limit(500);
      })(),
      (() => {
        let q = service
          .from("partner_commission_items")
          .select("product_id, partner_id, quantity, eligible_line_paise, commission_source, commission_rate, commission_amount_paise, status, created_at");
        if (fromIso) q = q.gte("created_at", fromIso);
        if (toIso) q = q.lte("created_at", toIso);
        return q.limit(1000);
      })(),
      service.from("partners").select("id, partner_code, referral_code, status"),
    ]);

    const schemaMissing = Boolean(
      (customProdsRes.error && isMissingCommissionSchemaError(customProdsRes.error)) ||
        (itemsRes.error && isMissingCommissionSchemaError(itemsRes.error))
    );

    const globalRate = Number(settingsRes.data?.default_commission_rate ?? 10);
    const salesMode = (settingsRes.data?.sales_commission_type as "percentage" | "fixed") || "percentage";
    const fixedAmt = Number(settingsRes.data?.sales_fixed_commission_amount ?? 0);

    const comms = commsRes.data || [];
    const liability = {
      pending: 0,
      approved: 0,
      available: 0,
      paid: 0,
      reversed: 0,
      refunded: 0,
    };
    for (const c of comms) {
      const amt = Math.round(Number(c.commission_amount || 0) * 100);
      const st = String(c.status || "pending") as keyof typeof liability;
      if (st in liability) liability[st] += amt;
    }

    const partnerMap = new Map((partnersRes.data || []).map((p) => [p.id, p]));
    const byPartnerMap = new Map<string, { partner_id: string; partner_code: string; orders: number; total_commission_paise: number; pending_paise: number; available_paise: number; paid_paise: number; reversed_paise: number }>();
    for (const c of comms) {
      const p = partnerMap.get(c.partner_id);
      const entry = byPartnerMap.get(c.partner_id) || {
        partner_id: c.partner_id,
        partner_code: p?.partner_code || c.partner_id.slice(0, 8),
        orders: 0,
        total_commission_paise: 0,
        pending_paise: 0,
        available_paise: 0,
        paid_paise: 0,
        reversed_paise: 0,
      };
      const paise = Math.round(Number(c.commission_amount || 0) * 100);
      entry.orders += 1;
      if (c.status === "reversed" || c.status === "refunded") entry.reversed_paise += paise;
      else {
        entry.total_commission_paise += paise;
        if (c.status === "pending" || c.status === "approved") entry.pending_paise += paise;
        else if (c.status === "available") entry.available_paise += paise;
        else if (c.status === "paid") entry.paid_paise += paise;
      }
      byPartnerMap.set(c.partner_id, entry);
    }

    const items = itemsRes.error ? [] : itemsRes.data || [];
    const prodIds = Array.from(new Set(items.map((i) => i.product_id).filter(Boolean) as string[]));
    const prodNameMap = new Map<string, string>();
    if (prodIds.length) {
      const { data: prods } = await service.from("products").select("id, name").in("id", prodIds);
      for (const p of prods || []) prodNameMap.set(p.id, p.name);
    }

    const byProductMap = new Map<string, { product_id: string; name: string; units: number; commission_paise: number; partner_ids: Set<string> }>();
    for (const item of items) {
      if (!item.product_id || item.status === "reversed" || item.status === "refunded") continue;
      const entry = byProductMap.get(item.product_id) || {
        product_id: item.product_id,
        name: prodNameMap.get(item.product_id) || "Product",
        units: 0,
        commission_paise: 0,
        partner_ids: new Set<string>(),
      };
      entry.units += Number(item.quantity || 0);
      entry.commission_paise += Number(item.commission_amount_paise || 0);
      entry.partner_ids.add(item.partner_id);
      byProductMap.set(item.product_id, entry);
    }

    const customProducts = (customProdsRes.error ? [] : customProdsRes.data || []).map((p) => {
      const resolved = resolveProductCommission({
        unitPriceRupees: Number(p.price || 0),
        quantity: 1,
        productCommissionType: p.partner_commission_type,
        productCommissionPercentage: p.partner_commission_percentage,
        globalDefaultRate: globalRate,
        salesCommissionType: salesMode,
        fixedCommissionRupees: fixedAmt,
      });
      return {
        ...p,
        effective_commission_rate: resolved.rate,
        estimated_commission_paise: resolved.commission_paise,
      };
    });

    res.json({
      schema_missing: schemaMissing,
      global_default_rate: globalRate,
      sales_commission_type: salesMode,
      liability_paise: liability,
      custom_products: customProducts,
      by_partner: Array.from(byPartnerMap.values()).sort((a, b) => b.total_commission_paise - a.total_commission_paise),
      by_product: Array.from(byProductMap.values())
        .map((p) => ({
          product_id: p.product_id,
          name: p.name,
          units: p.units,
          commission_paise: p.commission_paise,
          partner_count: p.partner_ids.size,
        }))
        .sort((a, b) => b.commission_paise - a.commission_paise),
    });
  } catch (err) {
    next(err);
  }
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
    const body = z
      .object({
        status: z.enum(["under_review", "accepted", "processing", "credited", "rejected", "failed", "cancelled"]),
        admin_comment: z.string().max(1000).optional(),
        transaction_reference: z.string().max(120).optional(),
        rejection_reason: z.string().max(1000).optional(),
        failure_reason: z.string().max(1000).optional(),
      })
      .parse(req.body);

    const service = createServiceClient();

    // Primary path: atomic RPC enforcing state machine, balance restoration, audit log & partner notification
    const { data: rpcRes, error: rpcErr } = await service.rpc("admin_transition_partner_withdrawal", {
      p_withdrawal_id: req.params.id,
      p_new_status: body.status,
      p_actor_id: req.user!.id,
      p_admin_comment: body.admin_comment || null,
      p_transaction_reference: body.transaction_reference || null,
      p_rejection_reason: body.rejection_reason || body.admin_comment || null,
      p_failure_reason: body.failure_reason || null,
    });

    if (!rpcErr && rpcRes) {
      const payload = rpcRes as { withdrawal?: Record<string, unknown>; duplicate?: boolean };
      return res.json(payload.withdrawal || rpcRes);
    }

    // If RPC threw a business validation error (P0001), return it cleanly
    if (rpcErr && rpcErr.code === "P0001") {
      return res.status(409).json({ error: rpcErr.message });
    }

    // Graceful pre-migration fallback if partner_finance_repair.sql hasn't been applied yet
    if (rpcErr && (rpcErr.code === "PGRST202" || rpcErr.code === "42883")) {
      const allowedFrom: Record<string, string[]> = {
        accepted: ["pending"],
        processing: ["accepted"],
        credited: ["accepted", "processing"],
        rejected: ["pending", "accepted"],
        cancelled: ["pending", "accepted"],
      };
      const prevs = allowedFrom[body.status] || [];
      const { data: withdrawal, error } = await service
        .from("partner_withdrawals")
        .update({
          status: body.status,
          admin_comment: body.admin_comment || body.rejection_reason || null,
          transaction_reference: body.transaction_reference || null,
          processed_by: req.user!.id,
          processed_at: ["credited", "rejected", "cancelled"].includes(body.status) ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", req.params.id)
        .in("status", prevs)
        .select()
        .maybeSingle();
      if (error) return res.status(400).json({ error: error.message });
      if (!withdrawal) return res.status(409).json({ error: "Invalid withdrawal status transition" });
      if (body.status === "rejected" || body.status === "cancelled") {
        await service.from("partner_commission_ledger").insert({
          partner_id: withdrawal.partner_id,
          withdrawal_id: withdrawal.id,
          entry_type: "withdrawal_cancelled",
          amount: Number(withdrawal.request_amount),
          description: `Withdrawal ${body.status} and balance restored`,
          created_by: req.user!.id,
        });
      }
      return res.json(withdrawal);
    }

    if (rpcErr) return res.status(400).json({ error: rpcErr.message });
    res.status(409).json({ error: "Withdrawal update failed" });
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

export default router;