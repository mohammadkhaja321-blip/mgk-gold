/* ============================================
   MGK GOLD COVERING — TypeScript Types
   ============================================ */

// --- Database types ---

export interface Profile {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  birth_date?: string | null;
  role: "customer" | "admin" | "manager";
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  parent_id: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  // Computed
  product_count?: number;
  subcategories?: Category[];
  fallback_image_url?: string | null;
}

export interface Product {
  id: string;
  category_id: string | null;
  subcategory_id: string | null;
  name: string;
  slug: string;
  sku: string;
  description: string | null;
  short_description: string | null;
  price: number;
  original_price: number | null;
  discount_percentage: number | null;
  material: string | null;
  weight: string | null;
  dimensions: string | null;
  finish: string | null;
  stock_quantity: number;
  total_stock?: number;
  reserved_stock?: number;
  available_stock?: number;
  low_stock_threshold: number;
  amazon_url?: string | null;
  flipkart_url?: string | null;
  rating: number;
  review_count: number;
  is_featured: boolean;
  is_bestseller: boolean;
  is_new_arrival: boolean;
  is_festival_special: boolean;
  is_active: boolean;
  cloudinary_image: string | null;
  cloudinary_public_id?: string | null;
  created_at: string;
  updated_at: string;
  // Relations
  category?: Category;
  images?: ProductImage[];
}

export interface ProductImage {
  id: string;
  product_id: string;
  image_url: string;
  public_id?: string | null;
  alt_text: string | null;
  media_type: "image" | "video";
  sort_order: number;
  is_primary: boolean;
  created_at: string;
}

export interface CartItem {
  id: string;
  cart_id: string;
  product_id: string;
  quantity: number;
  created_at: string;
  // Computed
  product?: Product;
}

export interface WishlistItem {
  id: string;
  wishlist_id: string;
  product_id: string;
  created_at: string;
  product?: Product;
}

export interface Address {
  id: string;
  user_id: string;
  full_name: string;
  phone: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  state: string;
  pincode: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface Order {
  id: string;
  user_id: string;
  order_number: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  payment_provider: string | null;
  payment_id: string | null;
  payment_expires_at?: string | null;
  reservation_status?: "NONE" | "ACTIVE" | "CONFIRMED" | "RELEASED" | "EXPIRED";
  reconciliation_status?: "NONE" | "REFUND_REQUIRED" | "REFUND_INITIATED" | "REFUNDED";
  failure_reason?: string | null;
  subtotal: number;
  discount: number;
  shipping_fee: number;
  tax: number;
  total: number;
  coupon_code?: string | null;
  coupon_discount_paise?: number;
  shipping_discount_paise?: number;
  payment_offer_discount_paise?: number;
  discount_breakdown?: {
    code: string;
    coupon_name?: string;
    coupon_discount_paise: number;
    shipping_discount_paise: number;
    payment_offer_discount_paise: number;
    payment_offer_stacked: boolean;
  } | null;
  shipping_address: Address | null;
  created_at: string;
  updated_at: string;
  // Relations
  items?: OrderItem[];
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string;
  product_name_snapshot: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  product?: {
    slug?: string | null;
    cloudinary_image?: string | null;
  } | null;
}

export interface Review {
  id: string;
  product_id: string;
  user_id: string;
  rating: number;
  title: string | null;
  comment: string | null;
  is_verified: boolean;
  created_at: string;
  // Relations
  profile?: Profile;
}

export interface Coupon {
  id: string;
  code: string;
  description: string | null;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  min_order_amount: number | null;
  max_discount_amount: number | null;
  usage_limit: number | null;
  usage_count: number;
  starts_at: string | null;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface CouponPricingBreakdown {
  currency: "INR";
  subtotal_paise: number;
  eligible_subtotal_paise: number;
  shipping_fee_paise: number;
  shipping_discount_paise: number;
  coupon_discount_paise: number;
  payment_offer_discount_paise: number;
  total_discount_paise: number;
  net_payable_paise: number;
  subtotal: number;
  shipping_fee: number;
  shipping_discount: number;
  coupon_discount: number;
  payment_offer_discount: number;
  total_discount: number;
  net_payable: number;
  payment_offer_stacked: boolean;
}

export interface AvailableCouponItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  terms_text: string | null;
  banner_url?: string | null;
  discount_type: "percentage" | "fixed" | "free_shipping" | "product_discount" | "category_discount";
  discount_value: number;
  min_order_paise: number | null;
  max_discount_paise: number | null;
  expires_at: string | null;
  payment_method_restrictions?: string[];
  assigned?: boolean;
  assigned_reason?: string | null;
  qualifies: boolean;
  reason_code: string | null;
  disqualify_reason: string | null;
  missing_amount_paise: number;
  preview_discount_paise: number;
}

export interface PromotionNotification {
  id: string;
  title: string;
  message: string;
  template_key: string;
  is_read: boolean;
  created_at: string;
  coupon_id: string | null;
}

export interface Collection {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  products?: Product[];
}

// --- Enums ---

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "returned";

export type PaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

// --- Component Props ---

export interface ProductCardProps {
  product: Product;
  onAddToCart?: (product: Product) => void;
  onAddToWishlist?: (product: Product) => void;
}

export interface CategoryCardProps {
  category: Category;
}

export interface PriceDisplayProps {
  price: number;
  originalPrice?: number | null;
  discountPercentage?: number | null;
  size?: "sm" | "md" | "lg";
}

// --- API Types ---

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ProductFilters {
  category?: string;
  subcategory?: string;
  minPrice?: number;
  maxPrice?: number;
  material?: string[];
  sortBy?: "price_asc" | "price_desc" | "newest" | "popular" | "rating";
  search?: string;
  page?: number;
  pageSize?: number;
  isFeatured?: boolean;
  isBestseller?: boolean;
  isNewArrival?: boolean;
  isFestivalSpecial?: boolean;
}
