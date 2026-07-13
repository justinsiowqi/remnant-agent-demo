export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type JsonSchema = Record<string, unknown>;

export interface ChatOptions {
  temperature?: number;
  format?: "json" | JsonSchema;
}

export interface LocalLlm {
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<string>;
}

interface OllamaOptions {
  baseUrl: string;
  model: string;
}

export function createOllamaClient({ baseUrl, model }: OllamaOptions): LocalLlm {
  return {
    async chat(messages, options = {}) {
      const requestBody: Record<string, unknown> = {
        model,
        messages,
        stream: false,
        options: {
          temperature: options.temperature ?? 0.2,
        },
      };

      if (options.format) {
        requestBody.format = options.format;
      }

      const response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      const text = await response.text();
      if (!response.ok) {
        throw new Error(`Ollama request failed (${response.status}): ${text}`);
      }

      const responseBody = JSON.parse(text) as { message?: { content?: string } };
      const content = responseBody.message?.content?.trim();
      if (!content) throw new Error("Ollama returned an empty response.");
      return content;
    },
  };
}
