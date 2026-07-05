import type { ProductQuote, ProductSearchResponse, SimilarProduct } from "./types.js";

interface RemnantClientOptions {
  baseUrl: string;
  token: string;
}

export interface RemnantClient {
  searchProducts(params: URLSearchParams): Promise<ProductSearchResponse>;
  getTotalCost(productId: string, country: string): Promise<ProductQuote>;
  getSimilarProducts(productId: string, limit?: number): Promise<SimilarProduct[]>;
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
  code?: string;
}

async function parseEnvelope<T>(response: Response): Promise<T> {
  const body = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || !body.success || body.data === undefined) {
    throw new Error(`Remnant API error ${response.status}: ${body.code ?? "UNKNOWN"} ${body.error ?? ""}`);
  }
  return body.data;
}

export function createRemnantClient({ baseUrl, token }: RemnantClientOptions): RemnantClient {
  async function get<T>(path: string): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    return parseEnvelope<T>(response);
  }

  return {
    searchProducts(params) {
      return get<ProductSearchResponse>(`/api/agent/products?${params}`);
    },

    getTotalCost(productId, country) {
      const params = new URLSearchParams({ country });
      return get<ProductQuote>(`/api/agent/products/${encodeURIComponent(productId)}/total-cost?${params}`);
    },

    async getSimilarProducts(productId, limit = 6) {
      const params = new URLSearchParams({ limit: String(limit) });
      const result = await get<{ items: SimilarProduct[]; totalCount: number }>(
        `/api/agent/products/${encodeURIComponent(productId)}/similar?${params}`,
      );
      return result.items;
    },
  };
}

