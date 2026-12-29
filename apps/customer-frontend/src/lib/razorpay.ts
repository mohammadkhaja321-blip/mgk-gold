/**
 * Razorpay Client-Side Handler
 * ============================
 * Handles loading the Razorpay script and opening the checkout modal.
 * Import this ONLY in client components ("use client").
 */

export interface RazorpayPaymentResult {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  image?: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  theme?: {
    color?: string;
  };
  handler: (response: RazorpayPaymentResult) => void;
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    confirm_close?: boolean;
  };
}

interface RazorpayInstance {
  open: () => void;
  close: () => void;
  on: (event: string, handler: (response: unknown) => void) => void;
}

declare global {
  interface Window {
    Razorpay: new (options: RazorpayCheckoutOptions) => RazorpayInstance;
  }
}

const RAZORPAY_KEY_ID = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "";

/**
 * Load Razorpay checkout script if not already loaded
 */
export function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(false);
      return;
    }

    if (window.Razorpay) {
      resolve(true);
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => {
      resolve(true);
    };
    script.onerror = () => {
      console.error("[Razorpay] Failed to load checkout.js");
      resolve(false);
    };
    document.body.appendChild(script);
  });
}

/**
 * Open Razorpay checkout modal
 */
export async function openRazorpayCheckout(params: {
  orderNumber: string;
  razorpayOrderId: string;
  amount: number; // in paise
  keyId?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  onSuccess: (result: RazorpayPaymentResult) => void;
  onDismiss?: () => void;
  onError?: (error: { code: string; description: string; reason: string }) => void;
}): Promise<void> {
  const loaded = await loadRazorpayScript();
  if (!loaded) {
    throw new Error("Failed to load Razorpay. Please check your internet connection.");
  }

  const key = params.keyId || RAZORPAY_KEY_ID;
  if (!key) {
    throw new Error("Razorpay is not configured. Key ID is missing.");
  }

  const options: RazorpayCheckoutOptions = {
    key,
    amount: params.amount,
    currency: "INR",
    name: "MGK Gold Covering",
    description: `Order #${params.orderNumber}`,
    order_id: params.razorpayOrderId,
    image: typeof window !== "undefined" ? `${window.location.origin}/favicon.ico` : undefined,
    prefill: {
      name: params.customerName || "",
      email: params.customerEmail || "",
      contact: params.customerPhone || "",
    },
    theme: {
      color: "#D4A017",
    },
    handler: (response: RazorpayPaymentResult) => {
      params.onSuccess(response);
    },
    modal: {
      ondismiss: () => {
        params.onDismiss?.();
      },
      escape: true,
      confirm_close: true,
    },
  };

  const razorpay = new window.Razorpay(options);

  // Handle payment failures
  razorpay.on("payment.failed", (response: unknown) => {
    const resp = response as {
      error: { code: string; description: string; reason: string; metadata?: { order_id: string; payment_id: string } };
    };
    console.error("[Razorpay] Payment failed", resp.error);
    params.onError?.(resp.error);
  });

  razorpay.open();
}
