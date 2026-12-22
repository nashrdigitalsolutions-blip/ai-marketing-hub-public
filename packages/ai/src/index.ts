import { GROQ_BASE_URL, GROQ_DEFAULT_MODEL, GroqProvider } from "./groq";
import { MockProvider } from "./mock";
import { OllamaProvider } from "./ollama";
import type { AiConfig, AiProvider, AiProviderName } from "./types";

export * from "./types";
export * from "./safety";
export { OllamaProvider } from "./ollama";
export { GroqProvider, GROQ_DEFAULT_MODEL } from "./groq";
export { MockProvider } from "./mock";

export function aiConfigFromEnv(env: Record<string, string | undefined> = process.env): AiConfig {
  const provider = (env.AI_PROVIDER ?? "ollama").toLowerCase() as AiProviderName;
  if (provider === "groq") {
    return {
      provider,
      baseUrl: GROQ_BASE_URL,
      model: env.GROQ_MODEL || GROQ_DEFAULT_MODEL,
      timeoutMs: Number(env.AI_TIMEOUT_MS) || 60_000,
      apiKey: env.GROQ_API_KEY?.trim(),
    };
  }
  return {
    provider: provider === "mock" ? "mock" : "ollama",
    baseUrl: env.OLLAMA_BASE_URL || "http://localhost:11434",
    model: env.OLLAMA_MODEL || "llama3.2:3b",
    timeoutMs: Number(env.AI_TIMEOUT_MS) || 60_000,
  };
}

/** Returns the configured provider. Model switching is per-call via `options.model`. */
export function createAiProvider(config: AiConfig = aiConfigFromEnv()): AiProvider {
  if (config.provider === "mock") return new MockProvider();
  return config.provider === "groq" ? new GroqProvider(config) : new OllamaProvider(config);
}
export * from "./content";
export * from "./support";
export * from "./ads";
export * from "./report";
