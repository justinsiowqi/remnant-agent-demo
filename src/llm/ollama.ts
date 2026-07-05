export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LocalLlm {
  chat(messages: ChatMessage[], options?: { temperature?: number }): Promise<string>;
}

interface OllamaOptions {
  baseUrl: string;
  model: string;
}

export function createOllamaClient({ baseUrl, model }: OllamaOptions): LocalLlm {
  return {
    async chat(messages, options = {}) {
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          options: {
            temperature: options.temperature ?? 0.2,
          },
        }),
      });

      const text = await response.text();
      if (!response.ok) {
        throw new Error(`Ollama request failed (${response.status}): ${text}`);
      }

      const body = JSON.parse(text) as { message?: { content?: string } };
      const content = body.message?.content?.trim();
      if (!content) throw new Error("Ollama returned an empty response.");
      return content;
    },
  };
}

