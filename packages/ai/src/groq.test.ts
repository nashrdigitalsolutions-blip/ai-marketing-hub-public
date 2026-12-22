import { afterEach, describe, expect, it, vi } from "vitest";
import { aiConfigFromEnv, createAiProvider } from "./index";

const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: '{"a":1}' } }] }), { status: 200 });
const groq = () => createAiProvider(aiConfigFromEnv({ AI_PROVIDER: "groq", GROQ_API_KEY: "test-key" }));

describe("GroqProvider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ignores a stored Ollama model name and asks for JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok());
    vi.stubGlobal("fetch", fetchMock);
    const res = await groq().chat([{ role: "user", content: "hi" }], { model: "llama3.2:3b", json: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(init.body);
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(body.model).toBe("openai/gpt-oss-120b");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0].content).toContain("JSON");
    expect(res.simulated).toBe(false);
  });

  it("fails clearly without a key or on an API error", async () => {
    await expect(createAiProvider(aiConfigFromEnv({ AI_PROVIDER: "groq" })).chat([])).rejects.toThrow("GROQ_API_KEY");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("limit", { status: 429 })));
    await expect(groq().chat([{ role: "user", content: "hi" }])).rejects.toThrow("429");
  });
});
