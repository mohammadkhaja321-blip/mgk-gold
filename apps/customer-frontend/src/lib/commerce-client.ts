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

const CART_CACHE_TTL_MS = 10000;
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

function isPendingItemId(itemId: string | undefined): boolean {
  return !itemId || itemId.startsWith("pending:");
}

function emitCartChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CART_CHANGED_EVENT));
  }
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
    sum += entry.quantity || 0;
  }
  return sum;
}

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
    if (item.product_id && item.quantity > 0) {
      nextMap.set(item.product_id, {
        itemId: item.id,
        quantity: item.quantity,
      });
    }
  }
  if (cartItemsByProduct) {
    for (const pid of pendingProductOps.keys()) {
      const localEntry = cartItemsByProduct.get(pid);
      if (localEntry) nextMap.set(pid, localEntry);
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
        if (item.product_id && item.quantity > 0) {
          serverMap.set(item.product_id, {
            itemId: item.id,
            quantity: item.quantity,
          });
        }
      }
      if (cartVersion === requestVersion && cartOwnerToken === requestToken) {
        if (hydrateOnly && cartItemsByProduct) {
          for (const [pid, localEntry] of cartItemsByProduct.entries()) {
            const serverEntry = serverMap.get(pid);
            if ((pendingProductOps.get(pid) ?? 0) > 0) {
              if (serverEntry && isPendingItemId(localEntry.itemId)) {
                serverMap.set(pid, {
                  itemId: serverEntry.itemId,
                  quantity: localEntry.quantity,
                });
              } else {
                serverMap.set(pid, localEntry);
              }
            }
          }
          for (const pid of pendingProductOps.keys()) {
            if (!cartItemsByProduct.has(pid)) {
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

export async function addToCart(productId: string, quantity = 1): Promise<void> {
  if (!getToken()) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new Error("Please sign in to add items to cart");
  }

  const map = ensureCartMap();
  const prev = map.get(productId);
  const nextQty = (prev?.quantity ?? 0) + quantity;
  const optimisticItemId = prev?.itemId ?? `pending:${productId}`;
  const opVersion = bumpProductVersion(productId);
  beginProductOp(productId);

  // Instant optimistic update before network request starts
  map.set(productId, { itemId: optimisticItemId, quantity: nextQty });
  cartFetchedAt = Date.now();
  emitCartChanged();

  return enqueueProductMutation(productId, async () => {
    try {
      await customerApi("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ productId, quantity }),
      });

      // Hydrate real server itemId if this was a newly added item
      const currentEntry = cartItemsByProduct?.get(productId);
      if (isPendingItemId(currentEntry?.itemId)) {
        try {
          await refreshCartSnapshot({ hydrateOnly: true });
        } catch (syncError) {
          console.error("Could not refresh cart item ID:", syncError);
        }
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

export async function setCartProductQty(
  productId: string,
  quantity: number,
  knownItemId?: string
): Promise<void> {
  if (!getToken()) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new Error("Please sign in to update your cart");
  }

  const nextQty = Math.max(0, quantity);
  const map = ensureCartMap();
  const prev = map.get(productId);
  const opVersion = bumpProductVersion(productId);
  beginProductOp(productId);

  // Instant optimistic update before network request starts
  if (nextQty <= 0) {
    map.delete(productId);
  } else {
    map.set(productId, {
      itemId: prev?.itemId ?? knownItemId ?? `pending:${productId}`,
      quantity: nextQty,
    });
  }
  cartFetchedAt = Date.now();
  emitCartChanged();

  return enqueueProductMutation(productId, async () => {
    try {
      const hydratedEntry = cartItemsByProduct?.get(productId);
      let itemId =
        (!isPendingItemId(hydratedEntry?.itemId) ? hydratedEntry?.itemId : undefined) ??
        (!isPendingItemId(knownItemId) ? knownItemId : undefined) ??
        (!isPendingItemId(prev?.itemId) ? prev?.itemId : undefined);

      if (!itemId) {
        const latest = await refreshCartSnapshot({ hydrateOnly: true });
        itemId = latest.get(productId)?.itemId;
      }

      if (!itemId) {
        // Already absent on server
        if (nextQty <= 0) return;
        await customerApi("/api/cart/items", {
          method: "POST",
          body: JSON.stringify({ productId, quantity: nextQty }),
        });
        await refreshCartSnapshot({ hydrateOnly: true });
        return;
      }

      await customerApi(`/api/cart/items/${itemId}`, {
        method: "PATCH",
        body: JSON.stringify({ quantity: nextQty }),
      });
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
  const nextQty = Math.max(0, quantity);
  let matchedProductId: string | null = null;
  let prev: CartProductEntry | undefined;
  if (cartItemsByProduct) {
    for (const [pid, entry] of cartItemsByProduct.entries()) {
      if (entry.itemId === itemId) {
        matchedProductId = pid;
        prev = entry;
        if (nextQty <= 0) cartItemsByProduct.delete(pid);
        else cartItemsByProduct.set(pid, { itemId, quantity: nextQty });
        cartFetchedAt = Date.now();
        emitCartChanged();
        break;
      }
    }
  }
  try {
    await customerApi(`/api/cart/items/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity: nextQty }),
    });
    if (!matchedProductId) {
      notifyCartChanged();
    }
  } catch (err) {
    if (matchedProductId && cartItemsByProduct) {
      if (prev) cartItemsByProduct.set(matchedProductId, prev);
      else cartItemsByProduct.delete(matchedProductId);
      emitCartChanged();
    }
    throw err;
  }
}

export async function removeCartItem(itemId: string): Promise<void> {
  let matchedProductId: string | null = null;
  let prev: CartProductEntry | undefined;
  if (cartItemsByProduct) {
    for (const [pid, entry] of cartItemsByProduct.entries()) {
      if (entry.itemId === itemId) {
        matchedProductId = pid;
        prev = entry;
        cartItemsByProduct.delete(pid);
        cartFetchedAt = Date.now();
        emitCartChanged();
        break;
      }
    }
  }
  try {
    await customerApi(`/api/cart/items/${itemId}`, { method: "DELETE" });
    if (!matchedProductId) {
      notifyCartChanged();
    }
  } catch (err) {
    if (matchedProductId && cartItemsByProduct && prev) {
      cartItemsByProduct.set(matchedProductId, prev);
      emitCartChanged();
    }
    throw err;
  }
}

export async function fetchCartItemsByProduct(): Promise<Map<string, CartProductEntry>> {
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
  if (cartItemsByProduct && Date.now() - cartFetchedAt < CART_CACHE_TTL_MS) {
    return new Map(cartItemsByProduct);
  }
  return refreshCartSnapshot({ hydrateOnly: true });
}

export async function fetchCartCount(): Promise<number | null> {
  if (!getToken()) return 0;
  try {
    const items = await fetchCartItemsByProduct();
    let sum = 0;
    for (const entry of items.values()) {
      sum += entry.quantity || 0;
    }
    return sum;
  } catch (error) {
    console.error("Could not refresh cart count:", error);
    return null;
  }
}
