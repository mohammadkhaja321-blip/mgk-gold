import type { Product, Category, PaginatedResponse } from "@/types";
import { customerApiServer } from "@/lib/api";

export type ProductQuery = {
  category?: string;
  search?: string;
  sortBy?: string;
  page?: number;
  pageSize?: number;
  featured?: boolean;
  bestseller?: boolean;
  newArrival?: boolean;
  festival?: boolean;
  minPrice?: number;
  maxPrice?: number;
};

function buildQueryString(query: ProductQuery): string {
  const params = new URLSearchParams();
  if (query.category) params.set("category", query.category);
  if (query.search) params.set("search", query.search);
  if (query.sortBy) params.set("sortBy", query.sortBy);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  if (query.featured) params.set("featured", "true");
  if (query.bestseller) params.set("bestseller", "true");
  if (query.newArrival) params.set("newArrival", "true");
  if (query.festival) params.set("festival", "true");
  if (query.minPrice != null) params.set("minPrice", String(query.minPrice));
  if (query.maxPrice != null) params.set("maxPrice", String(query.maxPrice));
  const queryString = params.toString();
  return queryString ? `?${queryString}` : "";
}

export async function fetchProducts(
  query: ProductQuery = {}
): Promise<
  PaginatedResponse<Product> & { source: "api" | "unavailable"; error?: string }
> {
  try {
    const response = await customerApiServer<PaginatedResponse<Product>>(
      `/api/products${buildQueryString(query)}`
    );
    if (!Array.isArray(response?.data)) {
      throw new Error("The product service returned an invalid response.");
    }
    return { ...response, source: "api" };
  } catch (error) {
    console.error("Could not load products from the customer API:", error);
    const page = query.page || 1;
    const pageSize = query.pageSize || 12;
    return {
      data: [],
      total: 0,
      page,
      pageSize,
      totalPages: 0,
      source: "unavailable",
      error: error instanceof Error ? error.message : "Product service unavailable.",
    };
  }
}

export async function fetchProductBySlug(
  slug: string
): Promise<{ product: Product | null; source: "api" | "unavailable"; error?: string }> {
  try {
    const product = await customerApiServer<Product>(`/api/products/slug/${slug}`);
    return { product: product?.id ? product : null, source: "api" };
  } catch (error) {
    console.error("Could not load product from the customer API:", error);
    return {
      product: null,
      source: "unavailable",
      error: error instanceof Error ? error.message : "Product service unavailable.",
    };
  }
}

export async function fetchCategories(): Promise<{
  data: Category[];
  source: "api" | "unavailable";
  error?: string;
}> {
  try {
    const response = await customerApiServer<{ data: Category[] }>("/api/categories");
    if (!Array.isArray(response?.data)) {
      throw new Error("The category service returned an invalid response.");
    }
    return { data: response.data, source: "api" };
  } catch (error) {
    console.error("Could not load categories from the customer API:", error);
    return {
      data: [],
      source: "unavailable",
      error: error instanceof Error ? error.message : "Category service unavailable.",
    };
  }
}

export async function fetchCategoryBySlug(slug: string): Promise<{
  category: Category | null;
  source: "api" | "unavailable";
  error?: string;
}> {
  try {
    const category = await customerApiServer<Category>(`/api/categories/${slug}`);
    return { category: category?.id ? category : null, source: "api" };
  } catch (error) {
    console.error("Could not load category from the customer API:", error);
    return {
      category: null,
      source: "unavailable",
      error: error instanceof Error ? error.message : "Category service unavailable.",
    };
  }
}
