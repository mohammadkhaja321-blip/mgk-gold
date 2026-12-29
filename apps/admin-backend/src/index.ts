import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { config } from "./config";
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
    origin: config.corsOrigin,
    credentials: true,
  })
);
app.use(express.json({ limit: "2mb" }));
app.use(morgan(config.nodeEnv === "production" ? "combined" : "dev"));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "mgk-admin-backend",
    env: config.nodeEnv,
    timestamp: new Date().toISOString(),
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
