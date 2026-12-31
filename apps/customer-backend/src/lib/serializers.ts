/**
 * Centralized customer-facing DTO serializers.
 *
 * STRICT PRIVACY GUARANTEE:
 * Admin-only internal product fields MUST NEVER appear in any customer API
 * response, cart payload, wishlist payload, collection payload, or order history.
 */

export const ADMIN_ONLY_PRODUCT_FIELDS = [
  "net_quantity",
  "net_quantity_unit",
  "net_quantity_unit_custom",
  "partner_commission_type",
  "partner_commission_percentage",
  "partner_commission_updated_at",
] as const;

export function stripAdminProductFields<T extends Record<string, unknown>>(product: T): T {
  const sanitized: Record<string, unknown> = { ...product };
  for (const field of ADMIN_ONLY_PRODUCT_FIELDS) {
    delete sanitized[field];
  }
  return sanitized as T;
}

export function sanitizeOrderForCustomer<T extends Record<string, unknown>>(order: T): T {
  const sanitized: Record<string, unknown> = { ...order };
  if (Array.isArray(sanitized.items)) {
    sanitized.items = sanitized.items.map((item) => {
      if (!item || typeof item !== "object") return item;
      const itemCopy: Record<string, unknown> = { ...(item as Record<string, unknown>) };
      if (itemCopy.product && typeof itemCopy.product === "object") {
        itemCopy.product = stripAdminProductFields(itemCopy.product as Record<string, unknown>);
      }
      return itemCopy;
    });
  }
  return sanitized as T;
}
