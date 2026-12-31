import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { config, getRawSupabaseEnvDiagnostics, isAllowedCorsOrigin } from "./config";
import { createAnonClient } from "./lib/supabase";
import { errorHandler, notFound } from "./middleware/error";
import { optionalAuth } from "./middleware/auth";
import { startReservationExpiryWorker, stopReservationExpiryWorker } from "./lib/inventory";

import authRouter from "./routes/auth";
import productsRouter from "./routes/products";
import categoriesRouter from "./routes/categories";
import collectionsRouter from "./routes/collections";
import cartRouter from "./routes/cart";
import wishlistRouter from "./routes/wishlist";
import ordersRouter from "./routes/orders";
import addressesRouter from "./routes/addresses";
import paymentSettingsRouter from "./routes/paymentSettings";
import partnersRouter from "./routes/partners";
import paymentsRouter from "./routes/payments";
import paymentWebhookRouter from "./routes/paymentWebhook";
import couponsRouter from "./routes/coupons";
import locationRouter from "./routes/location";
import shippingRouter from "./routes/shipping";
import discoveryRouter from "./routes/discovery";
import privacyPolicyRouter from "./routes/privacyPolicy";

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      callback(null, isAllowedCorsOrigin(origin));
    },
    credentials: true,
  })
);
app.use(
  "/api/payments/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  paymentWebhookRouter
);
app.use(express.json({ limit: "1mb" }));
app.use(morgan(config.nodeEnv === "production" ? "combined" : "dev"));
app.use(optionalAuth);

app.get("/health", async (req, res) => {
  const basePayload = {
    ok: true,
    service: "mgk-customer-backend",
    env: config.nodeEnv,
    timestamp: new Date().toISOString(),
    checks: {
      supabaseConfigured: Boolean(
        config.supabaseUrl && config.supabaseAnonKey && config.supabaseServiceRoleKey
      ),
      razorpayConfigured: Boolean(config.razorpayKeyId && config.razorpayKeySecret),
      googleMapsConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY),
      corsOriginsCount: config.corsOrigin.length,
    },
  };

  if (req.query.check !== "db") {
    return res.json(basePayload);
  }

  const sanitizeDiagText = (text: string | undefined) =>
    (text || "")
      .replace(/https?:\/\/\S+/gi, "[url]")
      .replace(/eyJ[A-Za-z0-9._-]+/g, "[jwt]")
      .replace(/sb_[A-Za-z0-9._-]+/g, "[key]")
      .slice(0, 120);

  const supabaseEnv = getRawSupabaseEnvDiagnostics();
  let dbCheck: { ok: boolean; errorName?: string; errorCode?: string; errorReason?: string };
  try {
    const supabase = createAnonClient();
    const { error } = await supabase
      .from("categories")
      .select("id", { head: true, count: "exact" });
    if (error) {
      dbCheck = {
        ok: false,
        errorName: "PostgrestError",
        errorCode: error.code || undefined,
        errorReason: sanitizeDiagText(error.message),
      };
    } else {
      dbCheck = { ok: true };
    }
  } catch (err) {
    const e = err as { name?: string; code?: string; message?: string };
    dbCheck = {
      ok: false,
      errorName: e?.name || "Error",
      errorCode: e?.code || undefined,
      errorReason: sanitizeDiagText(e?.message || String(err)),
    };
  }

  return res.json({
    ...basePayload,
    diagnostics: {
      supabaseEnv,
      dbCheck,
    },
  });
});

app.use("/api/auth", authRouter);
app.use("/api/products", productsRouter);
app.use("/api/categories", categoriesRouter);
app.use("/api/collections", collectionsRouter);
app.use("/api/cart", cartRouter);
app.use("/api/wishlist", wishlistRouter);
app.use("/api/orders", ordersRouter);
app.use("/api/addresses", addressesRouter);
app.use("/api/payment-settings", paymentSettingsRouter);
app.use("/api/partners", partnersRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/coupons", couponsRouter);
app.use("/api/location", locationRouter);
app.use("/api/shipping", shippingRouter);
app.use("/api/discovery", discoveryRouter);
app.use("/api/privacy-policy", privacyPolicyRouter);

app.use(notFound);
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`Customer API listening on http://localhost:${config.port}`);
  startReservationExpiryWorker();
});

const shutdown = () => {
  stopReservationExpiryWorker();
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
