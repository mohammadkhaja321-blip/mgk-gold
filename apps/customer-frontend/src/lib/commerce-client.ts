"use client";

import { CustomerApiError, clearSession, customerApi, getToken, setToken } from "@/lib/api";

export const CART_CHANGED_EVENT = "mgk:cart-changed";

let wishlistOwnerToken: string | null = null;
let wishlistProductIds: Set<string> | null = null;
let wishlistRequest: Promise<Set<string>> | null = null;

export type CartProductEntry = {
  itemId: string;
  quantity: number;
};

const CART_CACHE_TTL_MS = 5000;
let cartOwnerToken: string | null = null;
let cartItemsByProduct: Map<string, CartProductEntry> | null = null;
let cartRequest: Promise<Map<string, CartProductEntry>> | null = null;
let cartFetchedAt = 0;
let cartVersion = 0;
const productQueues = new Map<string, Promise<void>>();
const productMutationVersions = new Map<string, number>();
const pendingProductOps = new Map<string, number>();

function resetCartCache() {
  cartVersion += 1;
  cartItemsByProduct = null;
  cartRequest = null;
  cartFetchedAt = 0;
}

function bumpProductVersion(productId: string): number {
  const next = (productMutationVersions.get(productId) ?? 0) + 1;
  productMutationVersions.set(productId, next);
  return next;
}

function beginProductOp(productId: string) {
  pendingProductOps.set(productId, (pendingProductOps.get(productId) ?? 0) + 1);
}

function endProductOp(productId: string) {
  const next = (pendingProductOps.get(productId) ?? 1) - 1;
  if (next <= 0) pendingProductOps.delete(productId);
  else pendingProductOps.set(productId, next);
}

function enqueueProductMutation(
  productId: string,
  task: () => Promise<void>
): Promise<void> {
  const prev = productQueues.get(productId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  const tracked = next.finally(() => {
    if (productQueues.get(productId) === tracked) {
      productQueues.delete(productId);
    }
  });
  productQueues.set(productId, tracked);
  return next;
}

function ensureCartMap(): Map<string, CartProductEntry> {
  const token = getToken();
  if (cartOwnerToken !== token) {
    cartOwnerToken = token;
    resetCartCache();
  }
  if (!cartItemsByProduct) {
    cartItemsByProduct = new Map();
  }
  return cartItemsByProduct;
}

function emitCartChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CART_CHANGED_EVENT));
  }
}

export function clearCartCache() {
  productQueues.clear();
  productMutationVersions.clear();
  pendingProductOps.clear();
  resetCartCache();
  cartItemsByProduct = new Map();
  cartFetchedAt = Date.now();
  emitCartChanged();
}

export function getCachedCartItemsByProduct(): Map<string, CartProductEntry> | null {
  const token = getToken();
  if (!token) return new Map();
  if (cartOwnerToken !== token) return null;
  return cartItemsByProduct ? new Map(cartItemsByProduct) : null;
}

export function getCachedCartCount(): number | null {
  const cached = getCachedCartItemsByProduct();
  if (!cached) return null;
  let sum = 0;
  for (const entry of cached.values()) {
    sum += Number(entry.quantity) || 0;
  }
  return sum;
}

/**
 * Authoritatively seed the in-memory cart cache from a fresh GET /api/cart response.
 * Only preserves a local entry if that exact product currently has an in-flight write.
 */
export function seedCartCache(
  items: Array<{ id: string; product_id: string; quantity: number }>
) {
  const token = getToken();
  if (!token) return;
  if (cartOwnerToken !== token) {
    cartOwnerToken = token;
    resetCartCache();
  }
  const nextMap = new Map<string, CartProductEntry>();
  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    if (item.product_id && qty > 0) {
      nextMap.set(item.product_id, {
        itemId: item.id,
        quantity: qty,
      });
    }
  }
  if (cartItemsByProduct) {
    for (const [pid, count] of pendingProductOps.entries()) {
      if (count <= 0) continue;
      const localEntry = cartItemsByProduct.get(pid);
      if (localEntry && localEntry.quantity > 0) nextMap.set(pid, localEntry);
      else nextMap.delete(pid);
    }
  }
  cartItemsByProduct = nextMap;
  cartFetchedAt = Date.now();
  emitCartChanged();
}

async function handleExpiredSession(redirectToLogin: boolean) {
  try {
    await clearSession();
  } catch {
    setToken(null);
  }
  wishlistOwnerToken = null;
  wishlistProductIds = null;
  wishlistRequest = null;
  cartOwnerToken = null;
  productQueues.clear();
  productMutationVersions.clear();
  pendingProductOps.clear();
  resetCartCache();
  emitCartChanged();
  if (redirectToLogin && typeof window !== "undefined") {
    const next = `${window.location.pathname}${window.location.search}`;
    window.location.replace(`/login?next=${encodeURIComponent(next)}`);
  }
}

export function notifyCartChanged() {
  resetCartCache();
  emitCartChanged();
}

async function refreshCartSnapshot(
  { hydrateOnly = false }: { hydrateOnly?: boolean } = {}
): Promise<Map<string, CartProductEntry>> {
  const token = getToken();
  if (!token) {
    cartOwnerToken = null;
    resetCartCache();
    return new Map();
  }
  if (cartOwnerToken !== token) {
    cartOwnerToken = token;
    resetCartCache();
  }
  if (cartRequest) {
    return new Map(await cartRequest);
  }
  const requestVersion = cartVersion;
  const requestToken = token;
  cartRequest = customerApi<{
    data: Array<{ id: string; product_id: string; quantity: number }>;
  }>("/api/cart")
    .then((res) => {
      const serverMap = new Map<string, CartProductEntry>();
      for (const item of res.data || []) {
        const qty = Math.max(0, Number(item.quantity) || 0);
        if (item.product_id && qty > 0) {
          serverMap.set(item.product_id, {
            itemId: item.id,
            quantity: qty,
          });
        }
      }
      if (cartVersion === requestVersion && cartOwnerToken === requestToken) {
        if (cartItemsByProduct) {
          for (const [pid, count] of pendingProductOps.entries()) {
            if (count <= 0) continue;
            const localEntry = cartItemsByProduct.get(pid);
            const serverEntry = serverMap.get(pid);
            if (localEntry && localEntry.quantity > 0) {
              serverMap.set(pid, {
                itemId: serverEntry?.itemId || localEntry.itemId,
                quantity: localEntry.quantity,
              });
            } else {
              serverMap.delete(pid);
            }
          }
        }
        cartItemsByProduct = serverMap;
        cartFetchedAt = Date.now();
        cartRequest = null;
        if (hydrateOnly) {
          emitCartChanged();
        }
      }
      return serverMap;
    })
    .catch(async (error: unknown) => {
      if (cartVersion === requestVersion) {
        cartRequest = null;
      }
      if (error instanceof CustomerApiError && error.status === 401) {
        await handleExpiredSession(false);
        return new Map<string, CartProductEntry>();
      }
      throw error;
    });
  return new Map(await cartRequest);
}

/**
 * Add `quantity` units of a product to the cart.
 * - Uses idempotent PUT /api/cart/items/product/:productId with the EXACT target quantity
 *   so repeated/retried/queued clicks can NEVER multiply or abnormally duplicate items!
 * - Always stores the server-returned real cart_item ID immediately.
 */
export async function addToCart(productId: string, quantity = 1): Promise<void> {
  if (!getToken()) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new Error("Please sign in to add items to cart");
  }

  const delta = Math.max(1, Math.min(99, Math.floor(quantity)));
  const cacheWarm = cartItemsByProduct !== null;
  const map = ensureCartMap();
  const prev = map.get(productId);
  const optimisticNextQty = Math.min(99, (prev?.quantity ?? 0) + delta);
  const opVersion = bumpProductVersion(productId);
  beginProductOp(productId);

  // Instant optimistic update
  map.set(productId, {
    itemId: prev?.itemId ?? `pending:${productId}`,
    quantity: optimisticNextQty,
  });
  cartFetchedAt = Date.now();
  emitCartChanged();

  return enqueueProductMutation(productId, async () => {
    try {
      const res = cacheWarm
        ? await customerApi<{
            ok: boolean;
            quantity: number;
            item?: { id: string; product_id: string; quantity: number } | null;
          }>(`/api/cart/items/product/${productId}`, {
            method: "PUT",
            body: JSON.stringify({ quantity: optimisticNextQty }),
          })
        : await customerApi<{
            ok: boolean;
            quantity: number;
            item?: { id: string; product_id: string; quantity: number } | null;
          }>("/api/cart/items", {
            method: "POST",
            body: JSON.stringify({ productId, quantity: delta }),
          });

      // Only apply server snapshot if no newer click for this product is already queued
      if (productMutationVersions.get(productId) === opVersion && cartItemsByProduct) {
        const finalQty = Math.max(0, Number(res.quantity ?? optimisticNextQty));
        if (finalQty <= 0) {
          cartItemsByProduct.delete(productId);
        } else {
          cartItemsByProduct.set(productId, {
            itemId: res.item?.id || prev?.itemId || `pending:${productId}`,
            quantity: finalQty,
          });
        }
        cartFetchedAt = Date.now();
        emitCartChanged();
      }
    } catch (err) {
      if (err instanceof CustomerApiError && err.status === 401) {
        await handleExpiredSession(true);
        throw err;
      }
      if (productMutationVersions.get(productId) === opVersion && cartItemsByProduct) {
        if (prev) cartItemsByProduct.set(productId, prev);
        else cartItemsByProduct.delete(productId);
        cartFetchedAt = Date.now();
        emitCartChanged();
      }
      throw err;
    } finally {
      endProductOp(productId);
    }
  });
}

/**
 * IDEMPOTENT absolute quantity setter for a product.
 * Strictly sends PUT /api/cart/items/product/:productId { quantity } — NEVER falls back
 * to additive POST /api/cart/items (which previously caused exponential 2 -> 4 -> 17 -> 41 bugs!).
 */
export async function setCartProductQty(
  productId: string,
  quantity: number,
  knownItemId?: string
): Promise<void> {
  if (!getToken()) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new Error("Please sign in to update your cart");
  }

  const nextQty = Math.max(0, Math.min(99, Math.floor(quantity)));
  const map = ensureCartMap();
  const prev = map.get(productId);
  const opVersion = bumpProductVersion(productId);
  beginProductOp(productId);

  // Instant optimistic update
  if (nextQty <= 0) {
    map.delete(productId);
  } else {
    map.set(productId, {
      itemId: knownItemId ?? prev?.itemId ?? `pending:${productId}`,
      quantity: nextQty,
    });
  }
  cartFetchedAt = Date.now();
  emitCartChanged();

  return enqueueProductMutation(productId, async () => {
    try {
      const res = await customerApi<{
        ok: boolean;
        quantity: number;
        item?: { id: string; product_id: string; quantity: number } | null;
      }>(`/api/cart/items/product/${productId}`, {
        method: "PUT",
        body: JSON.stringify({ quantity: nextQty }),
      });

      if (productMutationVersions.get(productId) === opVersion && cartItemsByProduct) {
        const finalQty = Math.max(0, Number(res.quantity ?? nextQty));
        if (finalQty <= 0) {
          cartItemsByProduct.delete(productId);
        } else {
          cartItemsByProduct.set(productId, {
            itemId: res.item?.id || knownItemId || prev?.itemId || `pending:${productId}`,
            quantity: finalQty,
          });
        }
        cartFetchedAt = Date.now();
        emitCartChanged();
      }
    } catch (err) {
      if (err instanceof CustomerApiError && err.status === 401) {
        await handleExpiredSession(true);
        throw err;
      }
      if (productMutationVersions.get(productId) === opVersion && cartItemsByProduct) {
        if (prev) cartItemsByProduct.set(productId, prev);
        else cartItemsByProduct.delete(productId);
        cartFetchedAt = Date.now();
        emitCartChanged();
      }
      throw err;
    } finally {
      endProductOp(productId);
    }
  });
}

export async function toggleWishlist(productId: string): Promise<{ added: boolean }> {
  if (!getToken()) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new Error("Please sign in to use wishlist");
  }
  try {
    const result = await customerApi<{ added: boolean }>("/api/wishlist/toggle", {
      method: "POST",
      body: JSON.stringify({ productId }),
    });
    if (wishlistProductIds) {
      if (result.added) wishlistProductIds.add(productId);
      else wishlistProductIds.delete(productId);
    }
    return result;
  } catch (err) {
    if (err instanceof CustomerApiError && err.status === 401) {
      await handleExpiredSession(true);
    }
    throw err;
  }
}

export async function fetchWishlistProductIds(): Promise<Set<string>> {
  const token = getToken();
  if (!token) return new Set();
  if (wishlistOwnerToken !== token) {
    wishlistOwnerToken = token;
    wishlistProductIds = null;
    wishlistRequest = null;
  }
  if (wishlistProductIds) return new Set(wishlistProductIds);
  if (!wishlistRequest) {
    wishlistRequest = customerApi<{ data: Array<{ product_id: string }> }>("/api/wishlist")
      .then(({ data }) => {
        wishlistProductIds = new Set((data || []).map((item) => item.product_id));
        return wishlistProductIds;
      })
      .catch((error: unknown) => {
        wishlistRequest = null;
        throw error;
      });
  }
  return new Set(await wishlistRequest);
}

export async function updateCartQty(itemId: string, quantity: number): Promise<void> {
  if (cartItemsByProduct) {
    for (const [pid, entry] of cartItemsByProduct.entries()) {
      if (entry.itemId === itemId) {
        return setCartProductQty(pid, quantity, itemId);
      }
    }
  }
  await customerApi(`/api/cart/items/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify({ quantity: Math.max(0, Math.floor(quantity)) }),
  });
  notifyCartChanged();
}

export async function removeCartItem(itemId: string): Promise<void> {
  return updateCartQty(itemId, 0);
}

export async function fetchCartItemsByProduct(
  { force = false }: { force?: boolean } = {}
): Promise<Map<string, CartProductEntry>> {
  const token = getToken();
  if (!token) {
    cartOwnerToken = null;
    resetCartCache();
    return new Map();
  }
  if (cartOwnerToken !== token) {
    cartOwnerToken = token;
    resetCartCache();
  }
  if (!force && cartItemsByProduct && Date.now() - cartFetchedAt < CART_CACHE_TTL_MS) {
    return new Map(cartItemsByProduct);
  }
  return refreshCartSnapshot({ hydrateOnly: true });
}

export async function fetchCartCount({ force = false }: { force?: boolean } = {}): Promise<number | null> {
  if (!getToken()) return 0;
  try {
    const items = await fetchCartItemsByProduct({ force });
    let sum = 0;
    for (const entry of items.values()) {
      sum += Number(entry.quantity) || 0;
    }
    return sum;
  } catch (error) {
    console.error("Could not refresh cart count:", error);
    return null;
  }
}
