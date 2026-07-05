import type { AgentIntent, ProductQuote, SimilarProduct } from "../types.js";

export function rankProductsPrompt(input: {
  request: string;
  intent: AgentIntent;
  quotes: ProductQuote[];
  similar: SimilarProduct[];
}) {
  return [
    {
      role: "system" as const,
      content:
        "You are a concise Remnant shopping agent. Recommend sneakers using only the supplied API data. " +
        "Prefer lower landed cost, good seller readiness, strong seller reputation, and close relevance. " +
        "Mention caveats when shipping is unavailable or data is missing. " +
        "If similar listings include other brands, label them as cross-brand alternatives instead of pretending they match the requested brand.",
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        buyerRequest: input.request,
        extractedIntent: input.intent,
        quotes: input.quotes,
        similarToBestCandidate: input.similar,
        responseFormat:
          "Give a short recommendation with: Best pick, Why, Same-brand alternatives, Cross-brand similar options, Caveats.",
      }),
    },
  ];
}
