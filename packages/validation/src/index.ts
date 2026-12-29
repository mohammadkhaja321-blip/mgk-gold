import { z } from "zod";

const EMPTY_PLACEHOLDERS = new Set(["na", "n/a", "none", "nil", "null", "-"]);

export function normalizeOptionalUrl(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || EMPTY_PLACEHOLDERS.has(trimmed.toLowerCase())) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!/\s/.test(trimmed) && /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export const optionalHttpUrlSchema = z.preprocess(
  normalizeOptionalUrl,
  z
    .string()
    .max(500)
    .refine(
      (val) => {
        if (!val) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: "Enter a valid HTTP/HTTPS URL" }
    )
    .optional()
);

export const uuidSchema = z.string().uuid();

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const orderStatusSchema = z.enum([
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
]);

export const paymentStatusSchema = z.enum([
  "pending",
  "paid",
  "failed",
  "refunded",
]);

export const inventoryAdjustSchema = z.object({
  productId: uuidSchema,
  changeQuantity: z.number().int().refine((n) => n !== 0, {
    message: "changeQuantity cannot be 0",
  }),
  reason: z.string().trim().min(2).max(200),
  referenceId: z.string().optional(),
});
