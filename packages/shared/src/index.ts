export type UserRole = "customer" | "admin" | "manager";

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "returned";

export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

export type ReservationStatus =
  | "NONE"
  | "ACTIVE"
  | "CONFIRMED"
  | "RELEASED"
  | "EXPIRED";

export type ReconciliationStatus =
  | "NONE"
  | "REFUND_REQUIRED"
  | "REFUND_INITIATED"
  | "REFUNDED";

export interface StockBreakdown {
  total_stock: number;
  reserved_stock: number;
  available_stock: number;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount || 0);
}

export function computeAvailableStock(
  totalStock: number,
  reservedStock: number
): StockBreakdown {
  const total = Math.max(0, Number(totalStock || 0));
  const reserved = Math.max(0, Number(reservedStock || 0));
  return {
    total_stock: total,
    reserved_stock: reserved,
    available_stock: Math.max(0, total - reserved),
  };
}
