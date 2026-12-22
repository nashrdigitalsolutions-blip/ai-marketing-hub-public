import "server-only";
import { prisma, type AgentType } from "@aimh/database";
import { aiConfigFromEnv, createAiProvider, type ProviderHealth } from "@aimh/ai";
import type { UpdateAgentSettingInput } from "@aimh/shared";
import { errors } from "../errors";

/** What each agent does, and which phase delivers its automation. */
export const AGENT_INFO: Record<
  AgentType,
  { name: string; description: string; phase: number; canAutoExecute: boolean; usesThreshold?: boolean; autoLabel?: string; autoHelp?: string }
> = {
  CONTENT: { name: "Content agent", description: "Writes captions, scripts, carousels and content plans from brand knowledge.", phase: 3, canAutoExecute: false },
  SUPPORT: { name: "Support agent", description: "Answers DMs and comments from brand knowledge; escalates complaints, refunds and anything uncertain.", phase: 4, canAutoExecute: true, usesThreshold: true },
  SALES: { name: "Sales agent", description: "Recommends in-stock products and shares official product links when customers want to buy. Never offers discounts: those requests always go to a person. Off = buying replies wait for approval.", phase: 5, canAutoExecute: false },
  LEAD: {
    name: "Lead agent",
    description: "Creates and scores leads from DMs and comments, saves details customers share, and creates follow-ups when a lead turns hot.",
    phase: 5,
    canAutoExecute: true,
    autoLabel: "Auto-qualify",
    autoHelp: "With Auto on, the lead agent may move a hot lead with a strong buying signal from New/Contacted to Qualified. It never marks leads won or lost.",
  },
  COMMENT: { name: "Comment agent", description: "Answers comment questions publicly, saves buyers as leads, flags complaints and hides spam (auto-hide only in auto mode).", phase: 6, canAutoExecute: true, usesThreshold: true },
  ADS: { name: "Ads agent", description: "Reads ad performance and recommends changes (always needs approval).", phase: 6, canAutoExecute: false },
  ANALYTICS: { name: "Analytics agent", description: "Writes the daily marketing report.", phase: 7, canAutoExecute: false },
};

const ORDER: AgentType[] = ["CONTENT", "SUPPORT", "SALES", "LEAD", "COMMENT", "ADS", "ANALYTICS"];

export async function listAgentSettings(organizationId: string, brandId?: string | null) {
  const brands = await prisma.brand.findMany({
    where: { organizationId, isActive: true, ...(brandId ? { id: brandId } : {}) },
    select: { id: true, name: true, primaryColor: true },
    orderBy: { name: "asc" },
  });
  // Every brand gets a full set of agents, created with safe defaults when missing.
  const existing = await prisma.aiAgentSetting.findMany({ where: { organizationId, brandId: { in: brands.map((b) => b.id) } } });
  const have = new Set(existing.map((s) => `${s.brandId}:${s.agentType}`));
  const missing = brands.flatMap((b) => ORDER.filter((t) => !have.has(`${b.id}:${t}`)).map((agentType) => ({ organizationId, brandId: b.id, agentType })));
  if (missing.length) {
    await prisma.aiAgentSetting.createMany({
      data: missing.map((m) => ({ ...m, autoExecute: false, requireApproval: true, temperature: m.agentType === "CONTENT" ? 0.8 : 0.3 })),
      skipDuplicates: true,
    });
  }
  const settings = missing.length ? await prisma.aiAgentSetting.findMany({ where: { organizationId, brandId: { in: brands.map((b) => b.id) } } }) : existing;
  return brands.map((b) => ({
    brand: b,
    agents: ORDER.map((t) => settings.find((s) => s.brandId === b.id && s.agentType === t)!)
      .filter(Boolean)
      .map((s) => toAgentDto(s)),
  }));
}

function toAgentDto(s: Awaited<ReturnType<typeof prisma.aiAgentSetting.findFirstOrThrow>>) {
  return {
    id: s.id,
    brandId: s.brandId,
    agentType: s.agentType,
    ...AGENT_INFO[s.agentType],
    provider: s.provider,
    model: s.model,
    temperature: s.temperature,
    isEnabled: s.isEnabled,
    autoExecute: s.autoExecute,
    confidenceThreshold: s.confidenceThreshold,
    requireApproval: s.requireApproval,
    instructions: s.instructions,
    updatedAt: s.updatedAt.toISOString(),
  };
}
export type AgentSettingDto = ReturnType<typeof toAgentDto>;

export async function updateAgentSetting(organizationId: string, id: string, input: UpdateAgentSettingInput) {
  const s = await prisma.aiAgentSetting.findFirst({ where: { id, organizationId } });
  if (!s) throw errors.notFound("Agent not found");
  const info = AGENT_INFO[s.agentType];
  if (input.autoExecute && !info.canAutoExecute) throw errors.badRequest(`The ${info.name.toLowerCase()} always needs human approval`);
  if (input.requireApproval === false && (s.agentType === "ADS" || s.agentType === "SALES")) {
    throw errors.badRequest("Ads and sales actions always need approval");
  }
  const updated = await prisma.aiAgentSetting.update({
    where: { id: s.id },
    data: {
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      ...(input.autoExecute !== undefined ? { autoExecute: input.autoExecute } : {}),
      ...(input.requireApproval !== undefined ? { requireApproval: input.requireApproval } : {}),
      ...(input.confidenceThreshold !== undefined ? { confidenceThreshold: Math.round(input.confidenceThreshold * 100) / 100 } : {}),
      ...(input.provider !== undefined ? { provider: input.provider } : {}),
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.temperature !== undefined ? { temperature: Math.round(input.temperature * 100) / 100 } : {}),
      ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
    },
  });
  return toAgentDto(updated);
}

/** Support-agent outcomes over the last `days` days, from the inbox automation log. */
export async function agentActivity(organizationId: string, days = 7) {
  const since = new Date(Date.now() - days * 86_400_000);
  const [logs, grouped] = await Promise.all([
    prisma.automationLog.findMany({
      where: { organizationId, createdAt: { gte: since }, workflow: { key: { in: ["inbox-automation", "content-publishing"] } } },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: { id: true, event: true, status: true, message: true, createdAt: true },
    }),
    prisma.automationLog.groupBy({
      by: ["event"],
      where: { organizationId, createdAt: { gte: since }, event: { startsWith: "support." } },
      _count: { _all: true },
    }),
  ]);
  const count = (e: string) => grouped.find((g) => g.event === e)?._count._all ?? 0;
  return {
    days,
    support: {
      autoReplied: count("support.auto_send"),
      sentForApproval: count("support.needs_approval"),
      escalated: count("support.escalate"),
      ignoredSpam: count("support.ignore"),
    },
    recent: logs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
  };
}

export async function aiHealth(): Promise<ProviderHealth & { simulated: boolean }> {
  const cfg = aiConfigFromEnv();
  const health = await createAiProvider(cfg).health();
  return { ...health, simulated: cfg.provider === "mock" || !health.ok };
}
