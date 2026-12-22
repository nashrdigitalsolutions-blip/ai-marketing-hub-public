import type { AiConfig, AiProvider, ChatMessage, GenerateOptions, GenerateResult, ProviderHealth } from "./types";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b";

/** Hosted inference through Groq's OpenAI-compatible API, for deployments that cannot reach a local Ollama. */
export class GroqProvider implements AiProvider {
  readonly name = "groq" as const;

  constructor(private readonly config: AiConfig) {}

  private async request<T>(path: string, init: RequestInit, timeoutMs = this.config.timeoutMs): Promise<T> {
    if (!this.config.apiKey) throw new Error("GROQ_API_KEY is not set");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    init.signal?.addEventListener("abort", () => controller.abort(), { once: true });
    try {
      const res = await fetch(this.config.baseUrl + path, {
        ...init,
        signal: controller.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.config.apiKey}` },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Groq ${path} failed with ${res.status}: ${body.slice(0, 200)}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      if ((err as Error).name === "AbortError") throw new Error(`Groq request timed out after ${timeoutMs}ms`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async chat(messages: ChatMessage[], options: GenerateOptions = {}): Promise<GenerateResult> {
    // Agent settings may still hold an Ollama model name such as "llama3.2:3b".
    const requested = options.model;
    const model = requested && requested.includes("/") && !requested.includes(":") ? requested : this.config.model;
    const reasoning = model.startsWith("openai/gpt-oss");
    // Groq rejects JSON mode unless the word "JSON" appears in the messages.
    const sent =
      options.json && !messages.some((m) => /json/i.test(m.content))
        ? [{ role: "system" as const, content: "Reply with a JSON object." }, ...messages]
        : messages;
    const started = Date.now();
    const data = await this.request<{ choices?: { message?: { content?: string } }[]; model?: string }>("/chat/completions", {
      method: "POST",
      signal: options.signal,
      body: JSON.stringify({
        model,
        messages: sent,
        temperature: options.temperature ?? 0.4,
        // Reasoning tokens count against the limit, so leave room for them.
        max_completion_tokens: (options.maxTokens ?? 800) + (reasoning ? 1000 : 0),
        ...(reasoning ? { reasoning_effort: "low", include_reasoning: false } : {}),
        ...(options.json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    const text = data.choices?.[0]?.message?.content?.trim() ?? "";
    if (!text) throw new Error("Groq returned an empty answer");
    return { text, model: data.model ?? model, provider: "groq", simulated: false, durationMs: Date.now() - started };
  }

  async listModels(): Promise<string[]> {
    const data = await this.request<{ data?: { id: string }[] }>("/models", { method: "GET" }, 5000);
    return (data.data ?? []).map((m) => m.id);
  }

  async health(): Promise<ProviderHealth> {
    const base = { provider: "groq" as const, baseUrl: this.config.baseUrl, configuredModel: this.config.model };
    try {
      const models = await this.listModels();
      const available = models.includes(this.config.model);
      return { ...base, ok: true, models, modelAvailable: available, error: available ? undefined : `Model "${this.config.model}" is not offered by Groq` };
    } catch (err) {
      return { ...base, ok: false, models: [], modelAvailable: false, error: (err as Error).message };
    }
  }
}
