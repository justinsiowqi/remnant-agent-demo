import type { LocalLlm } from "../llm/ollama.js";
import type { RemnantClient } from "../remnant-client.js";
import { extractIntentPrompt } from "../prompts/extract-intent.js";
import { rankProductsPrompt } from "../prompts/rank-products.js";
import { agentIntentSchema, type AgentIntent, type ProductQuote, type SimilarProduct } from "../types.js";

interface RunAgentOptions {
  request: string;
  llm: LocalLlm;
  remnant: RemnantClient;
}

export interface AgentRunResult {
  intent: AgentIntent;
  quotes: ProductQuote[];
  similar: SimilarProduct[];
  recommendation: string;
}

function parseJsonObject(text: string) {
  const cleaned = text
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`Model did not return JSON: ${text}`);
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function extractIntent(request: string, llm: LocalLlm) {
  const content = await llm.chat(extractIntentPrompt(request), { temperature: 0 });
  const parsed = parseJsonObject(content);
  return agentIntentSchema.parse(parsed);
}

function buildSearchParams(intent: AgentIntent) {
  const params = new URLSearchParams({
    category: intent.category,
    sort: intent.sort,
    limit: "10",
  });

  if (intent.brand) {
    params.set("brand", intent.brand);
  } else {
    const searchTerm = intent.query
      .replace(/\b(sneakers?|shoes?|trainers?)\b/gi, "")
      .trim();

    params.set("q", searchTerm || intent.query);
  }

  if (intent.department) params.set("department", intent.department);
  if (intent.maxPrice !== null) params.set("maxPrice", String(intent.maxPrice));

  return params;
}

function byBestQuote(a: ProductQuote, b: ProductQuote) {
  if (a.total === null && b.total !== null) return 1;
  if (a.total !== null && b.total === null) return -1;
  if (a.total !== null && b.total !== null && a.total !== b.total) return a.total - b.total;

  const aRating = a.seller.averageRating ?? 0;
  const bRating = b.seller.averageRating ?? 0;
  return bRating - aRating;
}

export async function runSneakerShoppingAgent({
  request,
  llm,
  remnant,
}: RunAgentOptions): Promise<AgentRunResult> {
  const intent = await extractIntent(request, llm);
  const search = await remnant.searchProducts(buildSearchParams(intent));
  if (search.items.length === 0) {
    return {
      intent,
      quotes: [],
      similar: [],
      recommendation: "I could not find matching sneakers for that request.",
    };
  }

  const quotes = await Promise.all(
    search.items.slice(0, 5).map(async (item) => {
      const quote = await remnant.getTotalCost(item.id, intent.country);

      return {
        ...quote,
        product: {
          ...item,
          ...quote.product,
        },
      };
    }),
  );
  quotes.sort(byBestQuote);

  const best = quotes[0];
  const similar = best ? await remnant.getSimilarProducts(best.product.id, 6) : [];

  const recommendation = await llm.chat(
    rankProductsPrompt({ request, intent, quotes, similar }),
    { temperature: 0.2 },
  );

  return {
    intent,
    quotes,
    similar,
    recommendation,
  };
}
