import { z } from "zod";
import type { ChatMessage, LocalLlm } from "../llm/ollama.js";
import type { RemnantClient } from "../remnant-client.js";
import type { AgentIntent, ProductQuote, SimilarProduct } from "../types.js";
import {
  AgentToolMemory,
  agentActionJsonSchema,
  agentToolDefinitions,
  executeAgentTool,
  type AgentToolName,
} from "./sneaker-shopping-tools.js";

const maxAgentIterations = 8;

interface RunAgentOptions {
  request: string;
  llm: LocalLlm;
  remnant: RemnantClient;
}

export interface AgentDecisionLogEntry {
  iteration: number;
  action: string;
  arguments: unknown;
  rationale: string;
  success: boolean;
  observation: string;
  error?: string;
}

export interface AgentRunResult {
  intent: AgentIntent;
  quotes: ProductQuote[];
  similar: SimilarProduct[];
  recommendation: string;
  finalAnswer: {
    recommendation: string;
    caveats: string[];
  };
  decisionLog: AgentDecisionLogEntry[];
  observations: unknown[];
}

const agentActionSchema = z.object({
  tool: z.enum(["searchProducts", "getTotalCost", "getSimilarProducts", "checkSellerTrust", "finalAnswer"]),
  rationale: z.string().default(""),
  arguments: z.record(z.string(), z.unknown()).default({}),
});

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

function buildSystemPrompt() {
  return [
    "You are Remnant's sneaker-shopping agent.",
    "Choose exactly one next action each turn using the required JSON shape.",
    "Do not invent products, prices, shipping, seller facts, or URLs.",
    "Use searchProducts first unless prior observations already contain enough product data.",
    "Call getTotalCost before recommending a product because landed cost matters more than list price.",
    "Call checkSellerTrust for promising sellers before finalizing when seller data is available.",
    "Call getSimilarProducts for the best candidate when it would help compare same-brand or cross-brand alternatives.",
    "If search results are empty or weak, search again with adjusted terms, a wider budget, or adjacent brands before giving up.",
    "When finalizing, label cross-brand alternatives honestly and mention shipping or seller-data caveats.",
    `Stop after enough evidence by calling finalAnswer. You have at most ${maxAgentIterations} turns.`,
    "",
    "Available tools:",
    JSON.stringify(agentToolDefinitions, null, 2),
    "",
    "Return only JSON with this shape:",
    JSON.stringify(agentActionJsonSchema),
  ].join("\n");
}

function buildInitialMessages(request: string): ChatMessage[] {
  return [
    {
      role: "system",
      content: buildSystemPrompt(),
    },
    {
      role: "user",
      content: JSON.stringify({
        buyerRequest: request,
        instruction: "Pick the next action. Use the buyer's numeric budget for maxPrice when one is provided.",
      }),
    },
  ];
}

function observationMessage(iteration: number, observation: unknown) {
  return {
    role: "user" as const,
    content: JSON.stringify({
      observationAfterIteration: iteration,
      observation,
      instruction: "Pick the next action based on the buyer request and all observations so far.",
    }),
  };
}

function fallbackFinalAnswer(memory: AgentToolMemory) {
  const best = memory.quotes[0];
  if (!best) {
    const searched = memory.searches.some((search) => search.items.length > 0);
    return {
      recommendation: searched
        ? "I found listings but could not finish checking landed cost before the agent loop reached its limit."
        : "I could not find a verified sneaker recommendation before the agent loop reached its limit.",
      caveats: ["The agent hit its iteration cap before producing a final answer."],
    };
  }

  const total = best.total === null ? "with unavailable landed cost" : `at $${(best.total / 100).toFixed(2)} landed cost`;
  return {
    recommendation: `Best observed option is ${best.product.title} ${total} from ${
      best.seller.username ? `@${best.seller.username}` : "the observed seller"
    }.`,
    caveats: [
      "The agent hit its iteration cap before producing a final answer.",
      best.shipping.available ? "Shipping was available for the quoted destination." : "Shipping was unavailable for the quoted destination.",
    ],
  };
}

function formatRecommendation(finalAnswer: AgentRunResult["finalAnswer"]) {
  if (finalAnswer.caveats.length === 0) return finalAnswer.recommendation;
  return `${finalAnswer.recommendation}\n\nCaveats: ${finalAnswer.caveats.join("; ")}`;
}

function validationError(error: unknown) {
  if (error instanceof z.ZodError) {
    return error.issues.map((issue) => `${issue.path.join(".") || "action"}: ${issue.message}`).join("; ");
  }
  return error instanceof Error ? error.message : String(error);
}

export async function runSneakerShoppingAgent({
  request,
  llm,
  remnant,
}: RunAgentOptions): Promise<AgentRunResult> {
  const memory = new AgentToolMemory();
  const messages = buildInitialMessages(request);
  const decisionLog: AgentDecisionLogEntry[] = [];
  const observations: unknown[] = [];

  for (let iteration = 1; iteration <= maxAgentIterations; iteration += 1) {
    const content = await llm.chat(messages, {
      temperature: 0,
      format: agentActionJsonSchema,
    });
    messages.push({ role: "assistant", content });

    let action: z.infer<typeof agentActionSchema>;
    try {
      action = agentActionSchema.parse(parseJsonObject(content));
    } catch (error) {
      const message = validationError(error);
      const observation = {
        ok: false,
        summary: `Model action was invalid: ${message}`,
        error: message,
      };
      observations.push(observation);
      decisionLog.push({
        iteration,
        action: "invalidModelOutput",
        arguments: {},
        rationale: "The model did not emit a valid next-action object.",
        success: false,
        observation: observation.summary,
        error: message,
      });
      messages.push(observationMessage(iteration, observation));
      continue;
    }

    const observation = await executeAgentTool(action.tool as AgentToolName, action.arguments, {
      remnant,
      memory,
    });
    observations.push({
      tool: action.tool,
      ...observation,
    });
    decisionLog.push({
      iteration,
      action: action.tool,
      arguments: action.arguments,
      rationale: action.rationale,
      success: observation.ok,
      observation: observation.summary,
      error: observation.error,
    });
    messages.push(observationMessage(iteration, { tool: action.tool, ...observation }));

    if (action.tool === "finalAnswer" && memory.finalAnswer) {
      return {
        intent: memory.lastIntent,
        quotes: memory.quotes,
        similar: memory.similar,
        recommendation: formatRecommendation(memory.finalAnswer),
        finalAnswer: memory.finalAnswer,
        decisionLog,
        observations,
      };
    }
  }

  const finalAnswer = fallbackFinalAnswer(memory);
  return {
    intent: memory.lastIntent,
    quotes: memory.quotes,
    similar: memory.similar,
    recommendation: formatRecommendation(finalAnswer),
    finalAnswer,
    decisionLog,
    observations,
  };
}
