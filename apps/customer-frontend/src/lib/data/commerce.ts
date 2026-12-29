import { createClient } from "@/lib/supabase/server";
import type { Order, OrderItem, Address, CartItem, WishlistItem } from "@/types";

/**
 * Get user's cart items with product data
 */
export async function getCartItems(userId: string): Promise<CartItem[] | null> {
  try {
    const supabase = await createClient();

    // Get or create cart
    let { data: cart } = await supabase
      .from("carts")
      .select("id")
      .eq("user_id", userId)
      .single();

    if (!cart) {
      const { data: newCart } = await supabase
        .from("carts")
        .insert({ user_id: userId })
        .select("id")
        .single();
      cart = newCart;
    }

    if (!cart) return [];

    const { data, error } = await supabase
      .from("cart_items")
      .select("*, product:products(*, category:categories(*))")
      .eq("cart_id", cart.id);

    if (error) return null;
    return data as CartItem[];
  } catch {
    return null;
  }
}

/**
 * Add item to cart
 */
export async function addToCart(
  userId: string,
  productId: string,
  quantity = 1
): Promise<boolean> {
  try {
    const supabase = await createClient();

    // Get or create cart
    let { data: cart } = await supabase
      .from("carts")
      .select("id")
      .eq("user_id", userId)
      .single();

    if (!cart) {
      const { data: newCart } = await supabase
        .from("carts")
        .insert({ user_id: userId })
        .select("id")
        .single();
      cart = newCart;
    }

    if (!cart) return false;

    // Check if item exists
    const { data: existing } = await supabase
      .from("cart_items")
      .select("id, quantity")
      .eq("cart_id", cart.id)
      .eq("product_id", productId)
      .single();

    if (existing) {
      // Update quantity
      await supabase
        .from("cart_items")
        .update({ quantity: existing.quantity + quantity })
        .eq("id", existing.id);
    } else {
      // Insert new
      await supabase
        .from("cart_items")
        .insert({ cart_id: cart.id, product_id: productId, quantity });
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Update cart item quantity
 */
export async function updateCartItemQuantity(
  itemId: string,
  quantity: number
): Promise<boolean> {
  try {
    const supabase = await createClient();
    if (quantity <= 0) {
      await supabase.from("cart_items").delete().eq("id", itemId);
    } else {
      await supabase.from("cart_items").update({ quantity }).eq("id", itemId);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove item from cart
 */
export async function removeFromCart(itemId: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    await supabase.from("cart_items").delete().eq("id", itemId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Get user's wishlist items
 */
export async function getWishlistItems(userId: string): Promise<WishlistItem[] | null> {
  try {
    const supabase = await createClient();

    let { data: wishlist } = await supabase
      .from("wishlists")
      .select("id")
      .eq("user_id", userId)
      .single();

    if (!wishlist) {
      const { data: newWishlist } = await supabase
        .from("wishlists")
        .insert({ user_id: userId })
        .select("id")
        .single();
      wishlist = newWishlist;
    }

    if (!wishlist) return [];

    const { data, error } = await supabase
      .from("wishlist_items")
      .select("*, product:products(*, category:categories(*))")
      .eq("wishlist_id", wishlist.id);

    if (error) return null;
    return data as WishlistItem[];
  } catch {
    return null;
  }
}

/**
 * Toggle wishlist item
 */
export async function toggleWishlist(
  userId: string,
  productId: string
): Promise<{ added: boolean } | null> {
  try {
    const supabase = await createClient();

    let { data: wishlist } = await supabase
      .from("wishlists")
      .select("id")
      .eq("user_id", userId)
      .single();

    if (!wishlist) {
      const { data: newWishlist } = await supabase
        .from("wishlists")
        .insert({ user_id: userId })
        .select("id")
        .single();
      wishlist = newWishlist;
    }

    if (!wishlist) return null;

    // Check if item exists
    const { data: existing } = await supabase
      .from("wishlist_items")
      .select("id")
      .eq("wishlist_id", wishlist.id)
      .eq("product_id", productId)
      .single();

    if (existing) {
      await supabase.from("wishlist_items").delete().eq("id", existing.id);
      return { added: false };
    } else {
      await supabase
        .from("wishlist_items")
        .insert({ wishlist_id: wishlist.id, product_id: productId });
      return { added: true };
    }
  } catch {
    return null;
  }
}

/**
 * Get user's orders
 */
export async function getUserOrders(userId: string): Promise<Order[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("orders")
      .select("*, items:order_items(*)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (error) return null;
    return data as Order[];
  } catch {
    return null;
  }
}

/**
 * Get user's addresses
 */
export async function getUserAddresses(userId: string): Promise<Address[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("addresses")
      .select("*")
      .eq("user_id", userId)
      .order("is_default", { ascending: false });

    if (error) return null;
    return data as Address[];
  } catch {
    return null;
  }
}

/**
 * Create order from cart
 */
export async function createOrder(
  userId: string,
  addressId: string,
  couponCode?: string
): Promise<Order | null> {
  try {
    const supabase = await createClient();

    // Get cart items
    const cartItems = await getCartItems(userId);
    if (!cartItems || cartItems.length === 0) return null;

    // Get address
    const { data: address } = await supabase
      .from("addresses")
      .select("*")
      .eq("id", addressId)
      .single();

    if (!address) return null;

    // Calculate totals
    const subtotal = cartItems.reduce(
      (sum, item) => sum + (item.product?.price || 0) * item.quantity,
      0
    );
    const shipping = subtotal >= 999 ? 0 : 99;
    const total = subtotal + shipping;

    // Generate order number
    const orderNumber = `MGK-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(
      Math.random() * 10000
    )
      .toString()
      .padStart(4, "0")}`;

    // Create order
    const { data: order, error } = await supabase
      .from("orders")
      .insert({
        user_id: userId,
        order_number: orderNumber,
        status: "pending",
        payment_status: "pending",
        subtotal,
        discount: 0,
        shipping_fee: shipping,
        tax: 0,
        total,
        shipping_address: address,
      })
      .select()
      .single();

    if (error || !order) return null;

    // Create order items
    const orderItems = cartItems.map((item) => ({
      order_id: order.id,
      product_id: item.product_id,
      product_name_snapshot: item.product?.name || "Unknown Product",
      product_image_snapshot: item.product?.cloudinary_image || null,
      quantity: item.quantity,
      unit_price: item.product?.price || 0,
      total_price: (item.product?.price || 0) * item.quantity,
    }));

    await supabase.from("order_items").insert(orderItems);

    // Clear cart
    const { data: cart } = await supabase
      .from("carts")
      .select("id")
      .eq("user_id", userId)
      .single();

    if (cart) {
      await supabase.from("cart_items").delete().eq("cart_id", cart.id);
    }

    return order as Order;
  } catch {
    return null;
  }
}
