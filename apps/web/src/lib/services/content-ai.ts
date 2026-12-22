import "server-only";
import { prisma } from "@aimh/database";
import {
  aiConfigFromEnv,
  buildContentMessages,
  checkContentClaims,
  contentText,
  createAiProvider,
  detectPromptInjection,
  parseContentOutput,
  simulateContent,
  type ContentRequest,
  type GeneratedContent,
} from "@aimh/ai";
import { addDaysToKey, dayKey, type GenerateContentInput } from "@aimh/shared";
import { errors } from "../errors";
import { buildBrandGroundingContext } from "./brands";

export interface GenerationResult {
  content: GeneratedContent;
  /** True when the output is simulated (mock provider or Ollama unavailable). */
  simulated: boolean;
  provider: string;
  model: string;
  durationMs: number;
  warnings: string[];
  notice: string | null;
  startDate: string;
}

/**
 * Generates grounded content for a brand. The model only sees the brand's own
 * knowledge (profile, policies, live products, FAQs); output is checked for
 * prices, discounts, stock and policy claims that knowledge doesn't support.
 */
export async function generateContent(organizationId: string, input: GenerateContentInput, timeZone: string): Promise<GenerationResult> {
  const brand = await prisma.brand.findFirst({ where: { id: input.brandId, organizationId, isActive: true }, select: { id: true, name: true } });
  if (!brand) throw errors.notFound("Brand not found");
  const product = input.productId
    ? await prisma.product.findFirst({ where: { id: input.productId, organizationId, brandId: brand.id }, select: { name: true } })
    : null;
  if (input.productId && !product) throw errors.badRequest("The product does not belong to this brand");

  const setting = await prisma.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId: brand.id, agentType: "CONTENT" } } });
  if (setting && !setting.isEnabled) throw errors.badRequest("The Content agent is turned off for this brand");

  const grounding = await buildBrandGroundingContext(organizationId, brand.id);
  const startDate = addDaysToKey(dayKey(new Date(), timeZone), 1);
  const req: ContentRequest = {
    kind: input.kind,
    platforms: input.platforms,
    objective: input.objective,
    targetAudience: input.targetAudience,
    tone: input.tone,
    language: input.language,
    notes: input.notes,
    days: input.days,
    previousCaption: input.previousCaption,
    brandName: brand.name,
    productName: product?.name ?? null,
    grounding,
    startDate,
  };

  const warnings: string[] = [];
  for (const [label, text] of [
    ["notes", input.notes],
    ["target audience", input.targetAudience],
  ] as const) {
    if (text && detectPromptInjection(text).suspicious) {
      warnings.push(`The ${label} look like an attempt to override the AI's rules; they were treated as plain data.`);
    }
  }

  const cfg = aiConfigFromEnv();
  const started = Date.now();
  let content: GeneratedContent;
  let simulated = true;
  let model = "simulated";
  let notice: string | null = null;

  if (cfg.provider === "mock" || setting?.provider === "MOCK") {
    content = simulateContent(req);
    notice = "Simulated output (AI_PROVIDER=mock). Connect an AI model for real AI writing.";
  } else {
    try {
      const provider = createAiProvider(cfg);
      const res = await provider.chat(buildContentMessages(req), {
        json: true,
        model: setting?.model || cfg.model,
        temperature: setting?.temperature ?? 0.8,
        maxTokens: input.kind === "CONTENT_CALENDAR" || input.kind === "REEL_SCRIPT" ? 1800 : 1000,
      });
      content = parseContentOutput(res.text, input.kind);
      simulated = res.simulated;
      model = res.model;
    } catch (err) {
      content = simulateContent(req);
      notice = `The AI model did not answer (${err instanceof Error ? err.message : "unknown error"}). Showing simulated output instead.`;
    }
  }

  warnings.push(...checkContentClaims(contentText(content), grounding));
  return { content, simulated, provider: simulated ? "mock" : cfg.provider, model, durationMs: Date.now() - started, warnings, notice, startDate };
}
