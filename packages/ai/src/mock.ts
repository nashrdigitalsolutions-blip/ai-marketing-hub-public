import type { AiProvider, ChatMessage, GenerateOptions, GenerateResult, ProviderHealth } from "./types";

/**
 * Deterministic provider used when no local model is available.
 * Output is always flagged `simulated: true` so the UI can label it.
 */
export class MockProvider implements AiProvider {
  readonly name = "mock" as const;

  async chat(messages: ChatMessage[], options: GenerateOptions = {}): Promise<GenerateResult> {
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const topic = lastUser.replace(/\s+/g, " ").slice(0, 120);
    const text = options.json
      ? JSON.stringify({ simulated: true, summary: `Simulated response for: ${topic}` })
      : `[Simulated AI output — connect Ollama for real generation]\n${topic}`;
    return { text, model: "mock", provider: "mock", simulated: true, durationMs: 0 };
  }

  async listModels(): Promise<string[]> {
    return ["mock"];
  }

  async health(): Promise<ProviderHealth> {
    return { provider: "mock", ok: true, models: ["mock"], configuredModel: "mock", modelAvailable: true };
  }
}
