import { createClient } from "@/lib/supabase/server";
import type { Product, Category, ProductFilters, PaginatedResponse } from "@/types";

/**
 * Fetch products from Supabase with filters, sorting, and pagination.
 * Returns null if Supabase is not configured (dev mode with demo data).
 */
export async function getProducts(
  filters: ProductFilters = {}
): Promise<PaginatedResponse<Product> | null> {
  try {
    const supabase = await createClient();
    const {
      category,
      subcategory,
      minPrice,
      maxPrice,
      material,
      sortBy = "popular",
      search,
      page = 1,
      pageSize = 12,
      isFeatured,
      isBestseller,
      isNewArrival,
      isFestivalSpecial,
    } = filters;

    let query = supabase
      .from("products")
      .select("*, category:categories(*)", { count: "exact" })
      .eq("is_active", true);

    // Filters
    if (category) query = query.eq("category_id", category);
    if (subcategory) query = query.eq("subcategory_id", subcategory);
    if (minPrice) query = query.gte("price", minPrice);
    if (maxPrice) query = query.lte("price", maxPrice);
    if (material && material.length > 0) query = query.in("material", material);
    if (isFeatured) query = query.eq("is_featured", true);
    if (isBestseller) query = query.eq("is_bestseller", true);
    if (isNewArrival) query = query.eq("is_new_arrival", true);
    if (isFestivalSpecial) query = query.eq("is_festival_special", true);
    if (search) {
      query = query.or(`name.ilike.%${search}%,description.ilike.%${search}%,sku.ilike.%${search}%`);
    }

    // Sorting
    switch (sortBy) {
      case "price_asc":
        query = query.order("price", { ascending: true });
        break;
      case "price_desc":
        query = query.order("price", { ascending: false });
        break;
      case "newest":
        query = query.order("created_at", { ascending: false });
        break;
      case "rating":
        query = query.order("rating", { ascending: false });
        break;
      case "popular":
      default:
        query = query.order("review_count", { ascending: false });
        break;
    }

    // Pagination
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);

    const { data, error, count } = await query;

    if (error) {
      console.error("Error fetching products:", error);
      return null;
    }

    return {
      data: (data as Product[]) || [],
      total: count || 0,
      page,
      pageSize,
      totalPages: Math.ceil((count || 0) / pageSize),
    };
  } catch {
    // Supabase not configured
    return null;
  }
}

/**
 * Fetch a single product by slug
 */
export async function getProductBySlug(slug: string): Promise<Product | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*), images:product_images(*)")
      .eq("slug", slug)
      .eq("is_active", true)
      .single();

    if (error) {
      console.error("Error fetching product:", error);
      return null;
    }
    return data as Product;
  } catch {
    return null;
  }
}

/**
 * Fetch all active categories
 */
export async function getCategories(): Promise<Category[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("is_active", true)
      .is("parent_id", null)
      .order("sort_order", { ascending: true });

    if (error) {
      console.error("Error fetching categories:", error);
      return null;
    }
    return data as Category[];
  } catch {
    return null;
  }
}

/**
 * Fetch a category by slug with its products
 */
export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("slug", slug)
      .eq("is_active", true)
      .single();

    if (error) {
      console.error("Error fetching category:", error);
      return null;
    }
    return data as Category;
  } catch {
    return null;
  }
}

/**
 * Fetch featured products for the homepage
 */
export async function getFeaturedProducts(limit = 8): Promise<Product[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*)")
      .eq("is_active", true)
      .eq("is_featured", true)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) return null;
    return data as Product[];
  } catch {
    return null;
  }
}

/**
 * Fetch bestseller products
 */
export async function getBestsellerProducts(limit = 8): Promise<Product[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*)")
      .eq("is_active", true)
      .eq("is_bestseller", true)
      .order("review_count", { ascending: false })
      .limit(limit);

    if (error) return null;
    return data as Product[];
  } catch {
    return null;
  }
}

/**
 * Fetch new arrival products
 */
export async function getNewArrivals(limit = 8): Promise<Product[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*)")
      .eq("is_active", true)
      .eq("is_new_arrival", true)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) return null;
    return data as Product[];
  } catch {
    return null;
  }
}

/**
 * Search products
 */
export async function searchProducts(query: string, limit = 20): Promise<Product[] | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*)")
      .eq("is_active", true)
      .or(`name.ilike.%${query}%,description.ilike.%${query}%,sku.ilike.%${query}%`)
      .limit(limit);

    if (error) return null;
    return data as Product[];
  } catch {
    return null;
  }
}
