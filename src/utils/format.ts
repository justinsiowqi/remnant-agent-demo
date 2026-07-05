import type { ProductQuote, SimilarProduct } from "../types.js";

export function formatMoney(cents: number | null) {
  if (cents === null) return "unavailable";
  return `$${(cents / 100).toFixed(2)}`;
}

export function formatProductUrl(baseUrl: string, id: string) {
  return `${baseUrl}/products/${id}`;
}

export function formatQuoteLine(baseUrl: string, quote: ProductQuote) {
  const product = quote.product;
  const seller = quote.seller.username ? `@${quote.seller.username}` : "unknown seller";
  const rating = quote.seller.averageRating === null
    ? "no rating"
    : `${quote.seller.averageRating.toFixed(1)} rating`;

  return [
    `- ${product.title} (${product.brand ?? "Unknown"}, ${product.size ?? "n/a"})`,
    `  Total: ${formatMoney(quote.total)} | Shipping: ${quote.shipping.available ? formatMoney(quote.shipping.rate) : "unavailable"} | Seller: ${seller}, ${rating}`,
    `  ${formatProductUrl(baseUrl, product.id)}`,
  ].join("\n");
}

export function summarizeSimilar(items: SimilarProduct[]) {
  if (items.length === 0) return "No similar listings returned.";
  return items
    .slice(0, 5)
    .map((item) => `- ${item.title} (${item.brand ?? "Unknown"}, ${formatMoney(item.price)})`)
    .join("\n");
}

