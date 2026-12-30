import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { config, getRawSupabaseEnvDiagnostics, isAllowedCorsOrigin } from "./config";
import { createAnonClient } from "./lib/supabase";
import { isCloudinaryConfigured } from "./lib/cloudinary";
import { errorHandler, notFound } from "./middleware/error";

import authRouter from "./routes/auth";
import dashboardRouter from "./routes/dashboard";
import productsRouter from "./routes/products";
import inventoryRouter from "./routes/inventory";
import ordersRouter from "./routes/orders";
import categoriesRouter from "./routes/categories";
import collectionsRouter from "./routes/collections";
import uploadRouter from "./routes/upload";
import customersRouter from "./routes/customers";
import paymentSettingsRouter from "./routes/paymentSettings";
import partnersRouter from "./routes/partners";
import couponsRouter from "./routes/coupons";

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
app.use(express.json({ limit: "2mb" }));
app.use(morgan(config.nodeEnv === "production" ? "combined" : "dev"));

app.get("/health", async (req, res) => {
  const basePayload = {
    ok: true,
    service: "mgk-admin-backend",
    env: config.nodeEnv,
    timestamp: new Date().toISOString(),
    checks: {
      supabaseConfigured: Boolean(
        config.supabaseUrl && config.supabaseAnonKey && config.supabaseServiceRoleKey
      ),
      cloudinaryConfigured: isCloudinaryConfigured(),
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
app.use("/api/dashboard", dashboardRouter);
app.use("/api/products", productsRouter);
app.use("/api/inventory", inventoryRouter);
app.use("/api/orders", ordersRouter);
app.use("/api/categories", categoriesRouter);
app.use("/api/collections", collectionsRouter);
app.use("/api/upload", uploadRouter);
app.use("/api/customers", customersRouter);
app.use("/api/payment-settings", paymentSettingsRouter);
app.use("/api/partners", partnersRouter);
app.use("/api/coupons", couponsRouter);

app.use(notFound);
app.use(errorHandler);

app.listen(config.port, () => {
  console.log(`Admin API listening on http://localhost:${config.port}`);
});
