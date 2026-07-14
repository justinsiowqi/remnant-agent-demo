import { ChatOllama } from "@langchain/ollama";
import { isAIMessage, isToolMessage, type BaseMessage } from "@langchain/core/messages";
import { createAgent } from "langchain";
import type { RemnantClient } from "../remnant-client.js";
import type { AgentIntent, ProductQuote, SimilarProduct } from "../types.js";
import {
  AgentToolMemory,
  createSneakerShoppingLangChainTools,
  type AgentToolEvent,
  type AgentToolObservation,
} from "./sneaker-shopping-tools.js";

const maxToolSteps = 8;

interface RunAgentOptions {
  request: string;
  remnant: RemnantClient;
  ollamaBaseUrl: string;
  ollamaModel: string;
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

interface ToolCallSnapshot {
  name: string;
  args: unknown;
}

function buildSystemPrompt() {
  return [
    "You are Remnant's sneaker-shopping agent.",
    "Use tools to inspect live Remnant marketplace data before making claims.",
    "Do not invent products, prices, shipping, seller facts, or URLs.",
    "Use searchProducts first unless prior context already contains enough product data.",
    "Call getTotalCost before recommending a product because landed cost matters more than list price.",
    "Call checkSellerTrust for promising sellers before finalizing when seller data is available.",
    "Call getSimilarProducts for the best candidate when it would help compare same-brand or cross-brand alternatives.",
    "If search results are empty or weak, search again with adjusted terms, a wider budget, or adjacent brands before giving up.",
    "When finalizing, label cross-brand alternatives honestly and mention shipping or seller-data caveats.",
    "When you have enough evidence, stop calling tools and answer the buyer directly.",
  ].join("\n");
}

function buildBuyerPrompt(request: string) {
  return JSON.stringify({
    buyerRequest: request,
    instruction: "Find the best supported recommendation. Use the buyer's numeric budget for maxPrice when one is provided.",
  });
}

function fallbackFinalAnswer(memory: AgentToolMemory) {
  const best = memory.quotes[0];
  if (!best) {
    const searched = memory.searches.some((search) => search.items.length > 0);
    return {
      recommendation: searched
        ? "I found listings but could not finish checking landed cost before the agent stopped."
        : "I could not find a verified sneaker recommendation before the agent stopped.",
      caveats: ["The LangChain agent stopped before producing a usable final answer."],
    };
  }

  const total = best.total === null ? "with unavailable landed cost" : `at $${(best.total / 100).toFixed(2)} landed cost`;
  return {
    recommendation: `Best observed option is ${best.product.title} ${total} from ${
      best.seller.username ? `@${best.seller.username}` : "the observed seller"
    }.`,
    caveats: [
      "The LangChain agent stopped before producing a usable final answer.",
      best.shipping.available ? "Shipping was available for the quoted destination." : "Shipping was unavailable for the quoted destination.",
    ],
  };
}

function formatRecommendation(finalAnswer: AgentRunResult["finalAnswer"]) {
  if (finalAnswer.caveats.length === 0) return finalAnswer.recommendation;
  return `${finalAnswer.recommendation}\n\nCaveats: ${finalAnswer.caveats.join("; ")}`;
}

function contentToText(content: BaseMessage["content"]) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (typeof part === "object" && part !== null && "text" in part && typeof part.text === "string") {
        return part.text;
      }
      return "";
    })
    .join("")
    .trim();
}

function parseObservation(text: string): AgentToolObservation {
  try {
    const parsed = JSON.parse(text) as Partial<AgentToolObservation>;
    return {
      ok: Boolean(parsed.ok),
      summary: typeof parsed.summary === "string" ? parsed.summary : text,
      data: parsed.data,
      error: typeof parsed.error === "string" ? parsed.error : undefined,
    };
  } catch {
    return {
      ok: true,
      summary: text,
      data: text,
    };
  }
}

function getFinalAssistantText(messages: BaseMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!isAIMessage(message)) continue;
    const toolCalls = message.tool_calls ?? [];
    const text = contentToText(message.content).trim();
    if (toolCalls.length === 0 && text) return text;
  }

  return "";
}

function buildTrace(messages: BaseMessage[]) {
  const pendingToolCalls = new Map<string, ToolCallSnapshot>();
  const decisionLog: AgentDecisionLogEntry[] = [];
  const observations: unknown[] = [];

  for (const message of messages) {
    if (isAIMessage(message)) {
      for (const toolCall of message.tool_calls ?? []) {
        const key = toolCall.id ?? `${toolCall.name}-${pendingToolCalls.size}`;
        pendingToolCalls.set(key, {
          name: toolCall.name,
          args: toolCall.args,
        });
      }
      continue;
    }

    if (!isToolMessage(message)) continue;

    const call = pendingToolCalls.get(message.tool_call_id);
    const text = contentToText(message.content);
    const observation = parseObservation(text);
    const action = call?.name ?? message.name ?? "unknownTool";

    observations.push({
      tool: action,
      ...observation,
    });
    decisionLog.push({
      iteration: decisionLog.length + 1,
      action,
      arguments: call?.args ?? {},
      rationale: `LangChain selected ${action} as the next tool call.`,
      success: observation.ok && message.status !== "error",
      observation: observation.summary,
      error: observation.error,
    });
  }

  return { decisionLog, observations };
}

function buildTraceFromToolEvents(events: AgentToolEvent[]) {
  const decisionLog = events.map((event, index) => ({
    iteration: index + 1,
    action: event.tool,
    arguments: event.args,
    rationale: `LangChain selected ${event.tool} as the next tool call.`,
    success: event.observation.ok,
    observation: event.observation.summary,
    error: event.observation.error,
  }));
  const observations = events.map((event) => ({
    tool: event.tool,
    ...event.observation,
  }));

  return { decisionLog, observations };
}

function resultFromMemory(input: {
  memory: AgentToolMemory;
  recommendation: string;
  caveats?: string[];
  messages?: BaseMessage[];
}): AgentRunResult {
  const finalAnswer = {
    recommendation: input.recommendation,
    caveats: input.caveats ?? [],
  };
  const messageTrace = input.messages ? buildTrace(input.messages) : { decisionLog: [], observations: [] };
  const trace = messageTrace.decisionLog.length > 0 ? messageTrace : buildTraceFromToolEvents(input.memory.toolEvents);

  return {
    intent: input.memory.lastIntent,
    quotes: input.memory.quotes,
    similar: input.memory.similar,
    recommendation: formatRecommendation(finalAnswer),
    finalAnswer,
    decisionLog: trace.decisionLog,
    observations: trace.observations,
  };
}

export async function runSneakerShoppingAgent({
  request,
  remnant,
  ollamaBaseUrl,
  ollamaModel,
}: RunAgentOptions): Promise<AgentRunResult> {
  const memory = new AgentToolMemory();
  const tools = createSneakerShoppingLangChainTools({ remnant, memory });
  const model = new ChatOllama({
    baseUrl: ollamaBaseUrl,
    model: ollamaModel,
    temperature: 0,
    maxRetries: 2,
  });
  const agent = createAgent({
    model,
    tools,
    systemPrompt: buildSystemPrompt(),
  });

  try {
    const result = await agent.invoke(
      {
        messages: [{ role: "user", content: buildBuyerPrompt(request) }],
      },
      {
        recursionLimit: maxToolSteps * 2 + 2,
      },
    );
    const messages = result.messages as BaseMessage[];
    const recommendation = getFinalAssistantText(messages);

    if (recommendation) {
      return resultFromMemory({ memory, recommendation, messages });
    }

    const fallback = fallbackFinalAnswer(memory);
    return resultFromMemory({
      memory,
      recommendation: fallback.recommendation,
      caveats: fallback.caveats,
      messages,
    });
  } catch (error) {
    const fallback = fallbackFinalAnswer(memory);
    return resultFromMemory({
      memory,
      recommendation: fallback.recommendation,
      caveats: [
        ...fallback.caveats,
        error instanceof Error ? error.message : String(error),
      ],
    });
  }
}
