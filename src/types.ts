import { z } from "zod";

function normalizeSort(value: unknown) {
  if (typeof value !== "string") return value;
  const normalized = value.trim().toLowerCase();

  if (
    normalized === "price_asc" ||
    normalized === "price_ascending" ||
    normalized === "price_low_to_high" ||
    normalized === "lowest_price" ||
    normalized === "cheapest"
  ) {
    return "price_asc";
  }

  if (
    normalized === "newest" ||
    normalized === "latest" ||
    normalized === "recent"
  ) {
    return "newest";
  }

  return value;
}

export const agentIntentSchema = z.object({
  query: z.string().default("sneakers"),
  brand: z.string().nullable().default(null),
  department: z.enum(["MEN", "WOMEN"]).nullable().default(null),
  category: z.literal("SHOES").default("SHOES"),
  maxPrice: z.number().nullable().default(null),
  country: z.string().length(2).default("FR"),
  sort: z.preprocess(
    normalizeSort,
    z.enum(["price_asc", "newest"]).default("price_asc"),
  ),
});

export type AgentIntent = z.infer<typeof agentIntentSchema>;

export interface ProductSummary {
  id: string;
  title: string;
  price: number;
  discountPercent: number | null;
  size: string | null;
  brand: string | null;
  condition: string | null;
  seller: {
    id: string;
    username: string | null;
    averageRating: number | null;
  };
}

export interface ProductSearchResponse {
  items: ProductSummary[];
  nextCursor: string | null;
  totalCount: number;
}

export interface ProductQuote {
  product: ProductSummary & { effectivePrice: number };
  shipping: {
    country: string;
    rate: number;
    source: "product" | "sellerDefault" | "none";
    available: boolean;
    discountApplied: boolean;
  };
  total: number | null;
  quoteType: "pre_checkout";
  sellerPaymentReady: boolean;
  seller: {
    id: string;
    username: string | null;
    averageRating: number | null;
    reviewCount: number;
    typicalResponseMinutes: number | null;
    typicalResponseLabel: string | null;
  };
}

export type SimilarProduct = ProductSummary;
