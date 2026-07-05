export function extractIntentPrompt(request: string) {
  return [
    {
      role: "system" as const,
      content:
        "You extract shopping intent for a marketplace sneaker agent. " +
        "Return only valid compact JSON. Do not use markdown.",
    },
    {
      role: "user" as const,
      content: `Extract intent from this buyer request:

${request}

Return this JSON shape:
{
  "query": "short search query",
  "brand": "brand or null",
  "department": "MEN or WOMEN or null",
  "category": "SHOES",
  "maxPrice": number_or_null,
  "country": "two-letter country code, default FR",
  "sort": "price_asc or newest"
}

Rules:
- sort must be exactly "price_asc" or "newest".
- If the buyer asks for cheapest, lowest price, under a budget, or best value, use "price_asc".
- If no country is mentioned, use "FR".
- Return JSON only.`,
    },
  ];
}
