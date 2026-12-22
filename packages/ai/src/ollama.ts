import type { AiConfig, AiProvider, ChatMessage, GenerateOptions, GenerateResult, ProviderHealth } from "./types";

/** Local, free inference through Ollama's HTTP API (https://ollama.com). */
export class OllamaProvider implements AiProvider {
  readonly name = "ollama" as const;

  constructor(private readonly config: AiConfig) {}

  private async request<T>(path: string, init?: RequestInit, timeoutMs = this.config.timeoutMs): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const external = init?.signal;
    external?.addEventListener("abort", () => controller.abort(), { once: true });
    try {
      const res = await fetch(new URL(path, this.config.baseUrl), {
        ...init,
        signal: controller.signal,
        headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Ollama ${path} failed with ${res.status}: ${body.slice(0, 200)}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      if ((err as Error).name === "AbortError") throw new Error(`Ollama request timed out after ${timeoutMs}ms`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async chat(messages: ChatMessage[], options: GenerateOptions = {}): Promise<GenerateResult> {
    const model = options.model || this.config.model;
    const started = Date.now();
    const data = await this.request<{ message?: { content?: string }; model?: string }>("/api/chat", {
      method: "POST",
      signal: options.signal,
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        format: options.json ? "json" : undefined,
        options: {
          temperature: options.temperature ?? 0.4,
          num_predict: options.maxTokens ?? 800,
        },
      }),
    });
    return {
      text: data.message?.content?.trim() ?? "",
      model: data.model ?? model,
      provider: "ollama",
      simulated: false,
      durationMs: Date.now() - started,
    };
  }

  async listModels(): Promise<string[]> {
    const data = await this.request<{ models?: { name: string }[] }>("/api/tags", { method: "GET" }, 5000);
    return (data.models ?? []).map((m) => m.name);
  }

  async health(): Promise<ProviderHealth> {
    try {
      const models = await this.listModels();
      const configured = this.config.model;
      const available = models.some((m) => m === configured || m.split(":")[0] === configured);
      return {
        provider: "ollama",
        ok: true,
        baseUrl: this.config.baseUrl,
        models,
        configuredModel: configured,
        modelAvailable: available,
        error: available ? undefined : `Model "${configured}" is not pulled. Run: ollama pull ${configured}`,
      };
    } catch (err) {
      return {
        provider: "ollama",
        ok: false,
        baseUrl: this.config.baseUrl,
        models: [],
        configuredModel: this.config.model,
        modelAvailable: false,
        error: `Cannot reach Ollama at ${this.config.baseUrl}: ${(err as Error).message}`,
      };
    }
  }
}
