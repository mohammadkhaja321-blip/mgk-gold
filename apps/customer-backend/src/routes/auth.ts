import { Router } from "express";
import { z } from "zod";
import { createAnonClient, createServiceClient } from "../lib/supabase";
import { requireAuth } from "../middleware/auth";
import { config } from "../config";
import {
  checkIpRateLimit,
  issuePhoneOtp,
  verifyPhoneOtp,
} from "../lib/otp";
import { phoneToSyntheticEmail } from "../lib/otp/provider";
import { processAutomationEvent } from "../lib/coupons";

const router = Router();

function smtpHint(message: string) {
  if (/sending confirmation email|error sending|smtp/i.test(message)) {
    return (
      message +
      " — Configure custom SMTP in Supabase (Authentication → Emails) so confirmation links can be delivered."
    );
  }
  return message;
}

const siteUrl = config.corsOrigin[0] || "http://localhost:3000";

function clientIp(req: { headers: Record<string, unknown>; ip?: string }) {
  const xf = req.headers["x-forwarded-for"];
  if (typeof xf === "string" && xf.length) return xf.split(",")[0].trim();
  return req.ip || "unknown";
}

/** Ensure auth user + profile for phone, then mint a session via magic-link token hash. */
async function sessionForPhone(phoneE164: string, fullName?: string) {
  const service = createServiceClient();
  const anon = createAnonClient();
  const syntheticEmail = phoneToSyntheticEmail(phoneE164);

  // Prefer existing profile by phone
  const { data: byPhone } = await service
    .from("profiles")
    .select("id, email")
    .eq("phone", phoneE164)
    .maybeSingle();

  let userId = byPhone?.id as string | undefined;
  let emailForLink = byPhone?.email || syntheticEmail;
  let isNewUser = false;

  if (!userId) {
    const { data: created, error: createErr } = await service.auth.admin.createUser({
      email: syntheticEmail,
      email_confirm: true,
      phone: phoneE164,
      phone_confirm: true,
      user_metadata: {
        full_name: fullName || "",
        phone: phoneE164,
      },
    });

    if (createErr && !/already|registered|exists/i.test(createErr.message)) {
      throw new Error(createErr.message);
    }

    if (created?.user) {
      userId = created.user.id;
      emailForLink = syntheticEmail;
      isNewUser = true;
    } else {
      // Auth user already exists for this synthetic email — proceed via magic link
      emailForLink = syntheticEmail;
      const { data: linkProbe } = await service.auth.admin.generateLink({
        type: "magiclink",
        email: syntheticEmail,
      });
      userId = linkProbe?.user?.id;
      if (!userId) {
        throw new Error(createErr?.message || "Could not resolve existing phone user");
      }
      await service.auth.admin.updateUserById(userId, {
        phone: phoneE164,
        phone_confirm: true,
        user_metadata: {
          full_name: fullName || "",
          phone: phoneE164,
        },
      });
    }
  } else {
    await service.auth.admin.updateUserById(userId, {
      phone: phoneE164,
      phone_confirm: true,
      ...(fullName
        ? { user_metadata: { full_name: fullName, phone: phoneE164 } }
        : {}),
    }).catch(() => null);
  }

  await service
    .from("profiles")
    .upsert(
      {
        id: userId,
        phone: phoneE164,
        email: emailForLink,
        ...(fullName ? { full_name: fullName } : {}),
      },
      { onConflict: "id" }
    );

  const { data: linkData, error: linkErr } = await service.auth.admin.generateLink({
    type: "magiclink",
    email: emailForLink,
  });
  if (linkErr || !linkData?.properties?.hashed_token) {
    throw new Error(linkErr?.message || "Could not create login session");
  }

  const { data: verified, error: verErr } = await anon.auth.verifyOtp({
    token_hash: linkData.properties.hashed_token,
    type: "email",
  });
  if (verErr || !verified.session) {
    throw new Error(verErr?.message || "Session creation failed after OTP");
  }

  if (isNewUser && userId) {
    void processAutomationEvent({
      triggerEvent: "new_customer",
      customerId: userId,
      eventKey: `new_customer:${userId}`,
    }).catch((err) => {
      console.error("[coupons] welcome reward trigger failed:", err instanceof Error ? err.message : String(err));
    });
  }

  return { user: verified.user, session: verified.session };
}

// ─── Phone OTP (primary customer auth) ───────────────────────────

router.post("/send-otp", async (req, res, next) => {
  try {
    const body = z
      .object({
        phone: z.string().min(10).max(20),
      })
      .parse(req.body);

    try {
      checkIpRateLimit(clientIp(req));
    } catch (err) {
      return res.status(429).json({
        error: err instanceof Error ? err.message : "Rate limited",
      });
    }

    const issued = await issuePhoneOtp(body.phone);
    res.json({
      ok: true,
      phone: issued.phone,
      provider: issued.send.provider,
      resendAfterSec: issued.resendAfterSec,
      message:
        issued.send.provider === "development"
          ? `Development mode: use OTP ${config.otpDevCode}`
          : "OTP sent by SMS. Valid for 5 minutes.",
      ...(issued.send.debugOtp ? { debugOtp: issued.send.debugOtp } : {}),
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    const message = err instanceof Error ? err.message : "Could not send OTP";
    const status = /wait |limit|too many/i.test(message) ? 429 : 400;
    res.status(status).json({ error: message });
  }
});

router.post("/verify-otp", async (req, res, next) => {
  try {
    const body = z
      .object({
        phone: z.string().min(10).max(20).optional(),
        token: z.string().min(4).max(12),
        fullName: z.string().min(2).max(120).optional(),
        // Legacy email OTP (Supabase email confirm) — optional
        email: z.string().email().optional(),
        type: z.enum(["signup", "email", "recovery"]).optional(),
      })
      .parse(req.body);

    if (body.phone) {
      const phone = await verifyPhoneOtp(body.phone, body.token);
      const { user, session } = await sessionForPhone(phone, body.fullName);
      return res.json({ user, session });
    }

    if (body.email) {
      const supabase = createAnonClient();
      const { data, error } = await supabase.auth.verifyOtp({
        email: body.email,
        token: body.token.trim(),
        type: body.type || "signup",
      });
      if (error) return res.status(400).json({ error: error.message });
      if (data.user?.id) {
      void processAutomationEvent({
        triggerEvent: "new_customer",
        customerId: data.user.id,
        eventKey: `new_customer:${data.user.id}`,
      }).catch(() => null);
    }

    if (!data.session) {
        return res.status(400).json({ error: "OTP verified but no session created." });
      }
      return res.json({ user: data.user, session: data.session });
    }

    return res.status(400).json({ error: "phone or email is required" });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    const message = err instanceof Error ? err.message : "OTP verification failed";
    res.status(400).json({ error: message });
  }
});

// ─── Email auth (optional / legacy) ──────────────────────────────

router.post("/signup", async (req, res, next) => {
  try {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(6),
        fullName: z.string().min(2).max(120).optional(),
      })
      .parse(req.body);

    const supabase = createAnonClient();
    const { data, error } = await supabase.auth.signUp({
      email: body.email,
      password: body.password,
      options: {
        data: { full_name: body.fullName || "" },
        emailRedirectTo: `${siteUrl}/auth/callback`,
      },
    });

    if (error) {
      if (/already|registered/i.test(error.message)) {
        return res.status(400).json({
          error: "Account already exists. Sign in, or resend the confirmation link if not verified.",
          needsEmailConfirm: true,
        });
      }
      return res.status(400).json({ error: smtpHint(error.message) });
    }

    if (data.user?.id) {
      void processAutomationEvent({
        triggerEvent: "new_customer",
        customerId: data.user.id,
        eventKey: `new_customer:${data.user.id}`,
      }).catch(() => null);
    }

    if (!data.session) {
      return res.status(201).json({
        user: data.user,
        session: null,
        needsEmailConfirm: true,
        message:
          "Check your email for a confirmation link. Prefer phone OTP login for faster access.",
      });
    }

    res.status(201).json({
      user: data.user,
      session: data.session,
      needsEmailConfirm: false,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.post("/resend-confirmation", async (req, res, next) => {
  try {
    const body = z.object({ email: z.string().email() }).parse(req.body);
    const supabase = createAnonClient();
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: body.email,
      options: { emailRedirectTo: `${siteUrl}/auth/callback` },
    });
    if (error) return res.status(400).json({ error: smtpHint(error.message) });
    res.json({ ok: true, message: "Confirmation link resent. Check your inbox." });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(1),
      })
      .parse(req.body);

    const supabase = createAnonClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: body.email,
      password: body.password,
    });

    if (error) {
      const msg = error.message || "Login failed";
      if (/confirm|verified/i.test(msg)) {
        await supabase.auth
          .resend({
            type: "signup",
            email: body.email,
            options: { emailRedirectTo: `${siteUrl}/auth/callback` },
          })
          .catch(() => null);
        return res.status(200).json({
          user: null,
          session: null,
          needsEmailConfirm: true,
          message: "Your email is not verified yet. Open the confirmation link, then sign in.",
        });
      }
      return res.status(401).json({ error: msg });
    }

    res.json({ user: data.user, session: data.session });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: profile, error } = await service
      .from("profiles")
      .select("*")
      .eq("id", req.user!.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    res.json({ user: req.user, profile });
  } catch (err) {
    next(err);
  }
});

router.patch("/me", requireAuth, async (req, res, next) => {
  try {
    const body = z
      .object({
        full_name: z.string().min(2).max(120).optional(),
        phone: z.string().min(10).max(20).optional(),
        avatar_url: z.string().url().optional(),
        birth_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
          .optional()
          .nullable(),
      })
      .parse(req.body);

    const service = createServiceClient();
    const { data, error } = await service
      .from("profiles")
      .update(body)
      .eq("id", req.user!.id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

// ─── Permanent Account & Personal Data Deletion (Meta Compliance) ─────────

router.delete("/account", requireAuth, async (req, res, next) => {
  try {
    const parsed = z
      .object({
        confirm: z.literal("DELETE"),
      })
      .safeParse(req.body || {});

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Type "DELETE" to confirm permanent account deletion.',
      });
    }

    const userId = req.user!.id;
    const service = createServiceClient();

    // Prevent accidental deletion of store admin/manager accounts via customer endpoint
    const { data: profile } = await service
      .from("profiles")
      .select("id, role, phone, email")
      .eq("id", userId)
      .maybeSingle();

    if (profile?.role === "admin" || profile?.role === "manager") {
      return res.status(403).json({
        error: "Admin and manager accounts cannot be deleted from the customer portal.",
      });
    }

    const phone = typeof profile?.phone === "string" ? profile.phone : null;

    // Helper: ignore errors for optional/unmigrated tables so deletion completes reliably
    const bestEffort = async (fn: () => PromiseLike<unknown>) => {
      try {
        await fn();
      } catch {
        // Optional table may not be migrated yet in every environment
      }
    };

    // 1. Delete cart & cart items
    const { data: carts } = await service.from("carts").select("id").eq("user_id", userId);
    const cartIds = (carts || []).map((c) => c.id);
    if (cartIds.length > 0) {
      await bestEffort(() => service.from("cart_items").delete().in("cart_id", cartIds));
    }
    await bestEffort(() => service.from("carts").delete().eq("user_id", userId));

    // 2. Delete wishlist & wishlist items
    const { data: wishlists } = await service.from("wishlists").select("id").eq("user_id", userId);
    const wishlistIds = (wishlists || []).map((w) => w.id);
    if (wishlistIds.length > 0) {
      await bestEffort(() =>
        service.from("wishlist_items").delete().in("wishlist_id", wishlistIds)
      );
    }
    await bestEffort(() => service.from("wishlists").delete().eq("user_id", userId));

    // 3. Delete saved addresses, reviews, OTPs, and promotion/coupon assignments
    await bestEffort(() => service.from("addresses").delete().eq("user_id", userId));
    await bestEffort(() => service.from("reviews").delete().eq("user_id", userId));
    await bestEffort(() =>
      service.from("promotion_notifications").delete().eq("user_id", userId)
    );
    await bestEffort(() =>
      service.from("coupon_assignments").delete().eq("user_id", userId)
    );
    await bestEffort(() =>
      service.from("coupon_assignments").delete().eq("customer_id", userId)
    );
    if (phone) {
      const digits = phone.replace(/\D/g, "");
      const phoneCandidates = [...new Set([phone, digits, `+${digits}`])];
      await bestEffort(() => service.from("phone_otps").delete().in("phone", phoneCandidates));
    }

    // 4. Anonymize orders so accounting/tax records stay valid without personal identifiers
    await bestEffort(() =>
      service
        .from("orders")
        .update({
          user_id: null,
          shipping_name: "Deleted User",
          shipping_phone: null,
          shipping_address: null,
        })
        .eq("user_id", userId)
    );
    // Fallback if shipping_* columns differ on older schema
    await bestEffort(() =>
      service.from("orders").update({ user_id: null }).eq("user_id", userId)
    );

    // 5. Remove WhatsApp conversation messages & unlink profile
    await bestEffort(async () => {
      const { data: convs } = await service
        .from("whatsapp_conversations")
        .select("id")
        .eq("user_id", userId);
      const convIds = (convs || []).map((c) => c.id);
      if (convIds.length > 0) {
        await service.from("whatsapp_messages").delete().in("conversation_id", convIds);
        await service.from("whatsapp_conversations").delete().in("id", convIds);
      }
    });

    // 6. Remove partner profile link (if any) without breaking historical payout ledgers
    await bestEffort(() =>
      service.from("partners").update({ user_id: null, status: "inactive" }).eq("user_id", userId)
    );

    // 7. Delete profile row
    await bestEffort(() => service.from("profiles").delete().eq("id", userId));

    // 8. Permanently delete Supabase Auth user
    const { error: deleteUserErr } = await service.auth.admin.deleteUser(userId);
    if (deleteUserErr) {
      return res.status(500).json({
        error: `Could not complete permanent account deletion: ${deleteUserErr.message}`,
      });
    }

    return res.json({
      ok: true,
      deleted: true,
      message: "Your account and personal data have been permanently deleted.",
    });
  } catch (err) {
    next(err);
  }
});

export default router;
