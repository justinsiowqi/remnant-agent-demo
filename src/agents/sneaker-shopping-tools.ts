import { z } from "zod";
import type { RemnantClient } from "../remnant-client.js";
import {
  agentIntentSchema,
  type AgentIntent,
  type ProductQuote,
  type ProductSearchResponse,
  type ProductSummary,
  type SimilarProduct,
} from "../types.js";

export type AgentToolName =
  | "searchProducts"
  | "getTotalCost"
  | "getSimilarProducts"
  | "checkSellerTrust"
  | "finalAnswer";

export interface AgentToolDefinition {
  name: AgentToolName;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AgentToolObservation {
  ok: boolean;
  summary: string;
  data?: unknown;
  error?: string;
}

export interface AgentToolContext {
  remnant: RemnantClient;
  memory: AgentToolMemory;
}

const searchProductsArgsSchema = agentIntentSchema.extend({
  limit: z.number().int().min(1).max(20).default(10),
});

const getTotalCostArgsSchema = z.object({
  productId: z.string().min(1),
  country: z.string().length(2).default("FR"),
});

const getSimilarProductsArgsSchema = z.object({
  productId: z.string().min(1),
  limit: z.number().int().min(1).max(12).default(6),
});

const checkSellerTrustArgsSchema = z.object({
  sellerId: z.string().min(1),
  productId: z.string().min(1).optional(),
});

const finalAnswerArgsSchema = z.object({
  recommendation: z.string().min(1),
  caveats: z.array(z.string()).default([]),
});

export const agentToolDefinitions: AgentToolDefinition[] = [
  {
    name: "searchProducts",
    description: "Search Remnant sneaker listings. Use again with widened or adjusted filters when results are weak.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["query", "category", "country", "sort"],
      properties: {
        query: { type: "string", description: "Short sneaker search query." },
        brand: { type: ["string", "null"], description: "Brand filter, or null." },
        department: { type: ["string", "null"], enum: ["MEN", "WOMEN", null] },
        category: { type: "string", enum: ["SHOES"] },
        maxPrice: { type: ["number", "null"], description: "Max item price from the buyer request, before shipping, or null." },
        country: { type: "string", description: "Two-letter destination country code." },
        sort: { type: "string", enum: ["price_asc", "newest"] },
        limit: { type: "number", minimum: 1, maximum: 20 },
      },
    },
  },
  {
    name: "getTotalCost",
    description: "Get landed cost and richer seller/shipping details for one product.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["productId", "country"],
      properties: {
        productId: { type: "string" },
        country: { type: "string", description: "Two-letter destination country code." },
      },
    },
  },
  {
    name: "getSimilarProducts",
    description: "Find similar listings for a promising product, including cross-brand alternatives.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["productId"],
      properties: {
        productId: { type: "string" },
        limit: { type: "number", minimum: 1, maximum: 12 },
      },
    },
  },
  {
    name: "checkSellerTrust",
    description: "Summarize seller readiness, rating, reviews, and response speed from data already observed.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["sellerId"],
      properties: {
        sellerId: { type: "string" },
        productId: { type: "string" },
      },
    },
  },
  {
    name: "finalAnswer",
    description: "Finish with the buyer-facing recommendation once enough evidence has been gathered.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["recommendation"],
      properties: {
        recommendation: { type: "string" },
        caveats: { type: "array", items: { type: "string" } },
      },
    },
  },
];

export const agentActionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["tool", "rationale", "arguments"],
  properties: {
    tool: {
      type: "string",
      enum: agentToolDefinitions.map((tool) => tool.name),
    },
    rationale: {
      type: "string",
      description: "One short reason for this next action.",
    },
    arguments: {
      type: "object",
      description: "Arguments for the selected tool.",
    },
  },
};

export interface FinalAnswer {
  recommendation: string;
  caveats: string[];
}

export class AgentToolMemory {
  readonly productsById = new Map<string, ProductSummary>();
  readonly quotesByProductId = new Map<string, ProductQuote>();
  readonly similarByProductId = new Map<string, SimilarProduct[]>();
  readonly sellersById = new Map<string, SellerSnapshot>();
  searches: ProductSearchResponse[] = [];
  lastIntent: AgentIntent = agentIntentSchema.parse({});
  finalAnswer: FinalAnswer | null = null;

  rememberProduct(product: ProductSummary) {
    this.productsById.set(product.id, product);
    this.sellersById.set(product.seller.id, {
      id: product.seller.id,
      username: product.seller.username,
      averageRating: product.seller.averageRating,
    });
  }

  rememberQuote(quote: ProductQuote) {
    this.productsById.set(quote.product.id, quote.product);
    this.quotesByProductId.set(quote.product.id, quote);
    this.sellersById.set(quote.seller.id, {
      id: quote.seller.id,
      username: quote.seller.username,
      averageRating: quote.seller.averageRating,
      reviewCount: quote.seller.reviewCount,
      typicalResponseMinutes: quote.seller.typicalResponseMinutes,
      typicalResponseLabel: quote.seller.typicalResponseLabel,
      sellerPaymentReady: quote.sellerPaymentReady,
    });
  }

  get quotes() {
    return [...this.quotesByProductId.values()].sort(byBestQuote);
  }

  get similar() {
    const seen = new Set<string>();
    const result: SimilarProduct[] = [];
    for (const items of this.similarByProductId.values()) {
      for (const item of items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
      }
    }
    return result;
  }
}

interface SellerSnapshot {
  id: string;
  username: string | null;
  averageRating: number | null;
  reviewCount?: number;
  typicalResponseMinutes?: number | null;
  typicalResponseLabel?: string | null;
  sellerPaymentReady?: boolean;
}

function byBestQuote(a: ProductQuote, b: ProductQuote) {
  if (a.total === null && b.total !== null) return 1;
  if (a.total !== null && b.total === null) return -1;
  if (a.total !== null && b.total !== null && a.total !== b.total) return a.total - b.total;

  const aRating = a.seller.averageRating ?? 0;
  const bRating = b.seller.averageRating ?? 0;
  return bRating - aRating;
}

function buildSearchParams(args: z.infer<typeof searchProductsArgsSchema>) {
  const params = new URLSearchParams({
    category: args.category,
    sort: args.sort,
    limit: String(args.limit),
  });

  const query = args.query.trim();
  if (query) params.set("q", query);
  if (args.brand) params.set("brand", args.brand);
  if (args.department) params.set("department", args.department);
  if (args.maxPrice !== null) params.set("maxPrice", String(args.maxPrice));

  return params;
}

function compactProduct(product: ProductSummary) {
  return {
    id: product.id,
    title: product.title,
    brand: product.brand,
    priceCents: product.price,
    size: product.size,
    condition: product.condition,
    seller: {
      id: product.seller.id,
      username: product.seller.username,
      averageRating: product.seller.averageRating,
    },
  };
}

function compactQuote(quote: ProductQuote) {
  return {
    productId: quote.product.id,
    title: quote.product.title,
    brand: quote.product.brand,
    effectivePriceCents: quote.product.effectivePrice,
    totalCents: quote.total,
    shipping: {
      country: quote.shipping.country,
      available: quote.shipping.available,
      rateCents: quote.shipping.rate,
      source: quote.shipping.source,
    },
    sellerPaymentReady: quote.sellerPaymentReady,
    seller: quote.seller,
  };
}

function summarizeSearch(items: ProductSummary[], totalCount: number) {
  if (items.length === 0) return `Search returned 0 listings out of ${totalCount} total.`;
  const brands = [...new Set(items.map((item) => item.brand).filter(Boolean))].slice(0, 4).join(", ");
  return `Search returned ${items.length} listings out of ${totalCount} total${brands ? ` across ${brands}` : ""}.`;
}

function summarizeQuote(quote: ProductQuote) {
  const total = quote.total === null ? "unavailable total" : `$${(quote.total / 100).toFixed(2)} total`;
  const shipping = quote.shipping.available ? "shipping available" : "shipping unavailable";
  return `${quote.product.title}: ${total}, ${shipping}, seller ${quote.seller.username ?? quote.seller.id}.`;
}

function summarizeSellerTrust(snapshot: SellerSnapshot | undefined) {
  if (!snapshot) return "No seller data has been observed yet for that seller.";

  const signals = [
    snapshot.sellerPaymentReady === undefined ? null : `payment ${snapshot.sellerPaymentReady ? "ready" : "not ready"}`,
    snapshot.averageRating === null ? "no rating" : `${snapshot.averageRating.toFixed(1)} rating`,
    snapshot.reviewCount === undefined ? null : `${snapshot.reviewCount} reviews`,
    snapshot.typicalResponseLabel ?? null,
  ].filter(Boolean);

  return `Seller ${snapshot.username ? `@${snapshot.username}` : snapshot.id}: ${signals.join(", ")}.`;
}

function validationError(error: unknown) {
  if (error instanceof z.ZodError) {
    return error.issues.map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`).join("; ");
  }
  return error instanceof Error ? error.message : String(error);
}

export async function executeAgentTool(
  name: AgentToolName,
  args: unknown,
  context: AgentToolContext,
): Promise<AgentToolObservation> {
  try {
    switch (name) {
      case "searchProducts": {
        const parsed = searchProductsArgsSchema.parse(args);
        context.memory.lastIntent = parsed;
        const search = await context.remnant.searchProducts(buildSearchParams(parsed));
        context.memory.searches.push(search);
        for (const item of search.items) context.memory.rememberProduct(item);

        return {
          ok: true,
          summary: summarizeSearch(search.items, search.totalCount),
          data: {
            items: search.items.slice(0, parsed.limit).map(compactProduct),
            totalCount: search.totalCount,
            nextCursor: search.nextCursor,
          },
        };
      }

      case "getTotalCost": {
        const parsed = getTotalCostArgsSchema.parse(args);
        const product = context.memory.productsById.get(parsed.productId);
        const quote = await context.remnant.getTotalCost(parsed.productId, parsed.country);
        const mergedQuote = product
          ? {
              ...quote,
              product: {
                ...product,
                ...quote.product,
              },
            }
          : quote;
        context.memory.rememberQuote(mergedQuote);

        return {
          ok: true,
          summary: summarizeQuote(mergedQuote),
          data: compactQuote(mergedQuote),
        };
      }

      case "getSimilarProducts": {
        const parsed = getSimilarProductsArgsSchema.parse(args);
        const items = await context.remnant.getSimilarProducts(parsed.productId, parsed.limit);
        context.memory.similarByProductId.set(parsed.productId, items);
        for (const item of items) context.memory.rememberProduct(item);

        return {
          ok: true,
          summary: `Found ${items.length} similar listings for ${parsed.productId}.`,
          data: {
            productId: parsed.productId,
            items: items.map(compactProduct),
          },
        };
      }

      case "checkSellerTrust": {
        const parsed = checkSellerTrustArgsSchema.parse(args);
        const productQuote = parsed.productId ? context.memory.quotesByProductId.get(parsed.productId) : undefined;
        const snapshot = productQuote
          ? context.memory.sellersById.get(productQuote.seller.id)
          : context.memory.sellersById.get(parsed.sellerId);

        return {
          ok: Boolean(snapshot),
          summary: summarizeSellerTrust(snapshot),
          data: snapshot ?? { sellerId: parsed.sellerId, productId: parsed.productId ?? null },
        };
      }

      case "finalAnswer": {
        const parsed = finalAnswerArgsSchema.parse(args);
        context.memory.finalAnswer = parsed;

        return {
          ok: true,
          summary: "Final answer provided.",
          data: parsed,
        };
      }
    }
  } catch (error) {
    return {
      ok: false,
      summary: `Tool ${name} failed: ${validationError(error)}`,
      error: validationError(error),
    };
  }
}
