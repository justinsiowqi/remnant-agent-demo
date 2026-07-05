import "dotenv/config";

function requireEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function optionalEnv(name: string, fallback: string) {
  return process.env[name]?.trim() || fallback;
}

export const config = {
  remnantApiBaseUrl: optionalEnv("REMNANT_API_BASE_URL", "http://localhost:3001").replace(/\/+$/, ""),
  remnantAgentToken: requireEnv("REMNANT_AGENT_TOKEN"),
  ollamaBaseUrl: optionalEnv("OLLAMA_BASE_URL", "http://localhost:11434").replace(/\/+$/, ""),
  ollamaModel: optionalEnv("OLLAMA_MODEL", "gemma4:12b-mlx"),
};

