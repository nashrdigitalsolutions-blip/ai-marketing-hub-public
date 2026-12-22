export type AiProviderName = "ollama" | "groq" | "mock";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GenerateOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** Ask the model to return strict JSON. */
  json?: boolean;
  signal?: AbortSignal;
}

export interface GenerateResult {
  text: string;
  model: string;
  provider: AiProviderName;
  /** True when output was produced by the mock provider (not a real model). */
  simulated: boolean;
  durationMs: number;
}

export interface ProviderHealth {
  provider: AiProviderName;
  ok: boolean;
  baseUrl?: string;
  models: string[];
  configuredModel: string;
  modelAvailable: boolean;
  error?: string;
}

export interface AiProvider {
  readonly name: AiProviderName;
  chat(messages: ChatMessage[], options?: GenerateOptions): Promise<GenerateResult>;
  listModels(): Promise<string[]>;
  health(): Promise<ProviderHealth>;
}

export interface AiConfig {
  provider: AiProviderName;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** Groq only. Server-side secret: never sent to the browser. */
  apiKey?: string;
}
