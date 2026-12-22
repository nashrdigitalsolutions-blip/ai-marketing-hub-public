import "server-only";
import { prisma } from "@aimh/database";

export interface ModuleStat {
  label: string;
  value: number | string;
}

/** Live, tenant-scoped counts shown on module pages that ship in later phases. */
export async function getModuleStats(href: string, organizationId: string, brandId?: string | null): Promise<ModuleStat[]> {
  const org = { organizationId };
  const b = brandId ? { brandId } : {};
  switch (href) {
    case "/accounts": {
      const [ig, fb, expired] = await Promise.all([
        prisma.socialAccount.count({ where: { ...org, ...b, platform: "INSTAGRAM" } }),
        prisma.socialAccount.count({ where: { ...org, ...b, platform: "FACEBOOK" } }),
        prisma.socialAccount.count({ where: { ...org, ...b, OR: [{ status: { not: "CONNECTED" } }, { tokenStatus: { in: ["EXPIRED", "EXPIRING"] } }] } }),
      ]);
      return [
        { label: "Instagram accounts", value: ig },
        { label: "Facebook Pages", value: fb },
        { label: "Need attention", value: expired },
      ];
    }
    case "/content": {
      const [drafts, pending, ai] = await Promise.all([
        prisma.post.count({ where: { ...org, ...b, status: "DRAFT" } }),
        prisma.post.count({ where: { ...org, ...b, status: "PENDING_APPROVAL" } }),
        prisma.post.count({ where: { ...org, ...b, aiGenerated: true } }),
      ]);
      return [
        { label: "Drafts", value: drafts },
        { label: "Pending approval", value: pending },
        { label: "AI-generated posts", value: ai },
      ];
    }
    case "/calendar": {
      const post = brandId ? { post: { brandId } } : {};
      const [scheduled, published, failed] = await Promise.all([
        prisma.postPublication.count({ where: { ...org, ...post, status: "PENDING" } }),
        prisma.postPublication.count({ where: { ...org, ...post, status: "PUBLISHED" } }),
        prisma.postPublication.count({ where: { ...org, ...post, status: "FAILED" } }),
      ]);
      return [
        { label: "Scheduled publications", value: scheduled },
        { label: "Published", value: published },
        { label: "Failed", value: failed },
      ];
    }
    case "/inbox": {
      const [open, escalated, human] = await Promise.all([
        prisma.conversation.count({ where: { ...org, ...b, status: { in: ["OPEN", "PENDING"] } } }),
        prisma.conversation.count({ where: { ...org, ...b, status: "ESCALATED" } }),
        prisma.conversation.count({ where: { ...org, ...b, mode: "HUMAN" } }),
      ]);
      return [
        { label: "Open conversations", value: open },
        { label: "Escalated", value: escalated },
        { label: "In human mode", value: human },
      ];
    }
    case "/agents": {
      const [enabled, auto] = await Promise.all([
        prisma.aiAgentSetting.count({ where: { ...org, ...b, isEnabled: true } }),
        prisma.aiAgentSetting.count({ where: { ...org, ...b, autoExecute: true } }),
      ]);
      return [
        { label: "Agent configurations", value: enabled },
        { label: "Auto-execute enabled", value: auto },
        { label: "Default model", value: process.env.OLLAMA_MODEL ?? "llama3.2:3b" },
      ];
    }
    case "/leads": {
      const [total, hot, followUps] = await Promise.all([
        prisma.lead.count({ where: { ...org, ...b } }),
        prisma.lead.count({ where: { ...org, ...b, category: "HOT", status: { notIn: ["WON", "LOST"] } } }),
        prisma.lead.count({ where: { ...org, ...b, nextFollowUpAt: { lte: new Date(Date.now() + 86_400_000) } } }),
      ]);
      return [
        { label: "Leads", value: total },
        { label: "Hot & open", value: hot },
        { label: "Follow-ups due", value: followUps },
      ];
    }
    case "/pipeline": {
      const [open, won] = await Promise.all([
        prisma.salesOpportunity.count({ where: { ...org, ...b, stage: { in: ["DISCOVERY", "PROPOSAL", "NEGOTIATION"] } } }),
        prisma.salesOpportunity.count({ where: { ...org, ...b, stage: "WON" } }),
      ]);
      const products = await prisma.product.count({ where: { ...org, ...b, isActive: true } });
      return [
        { label: "Open opportunities", value: open },
        { label: "Won deals", value: won },
        { label: "Active products", value: products },
      ];
    }
    case "/ads": {
      const [active, paused, metrics] = await Promise.all([
        prisma.campaign.count({ where: { ...org, ...b, status: "ACTIVE" } }),
        prisma.campaign.count({ where: { ...org, ...b, status: "PAUSED" } }),
        prisma.adMetric.count({ where: { ...org, ...(brandId ? { campaign: { brandId } } : {}) } }),
      ]);
      return [
        { label: "Active campaigns", value: active },
        { label: "Paused", value: paused },
        { label: "Daily metric rows", value: metrics },
      ];
    }
    case "/analytics": {
      const post = brandId ? { post: { brandId } } : {};
      const [pubs, brands] = await Promise.all([
        prisma.postPublication.count({ where: { ...org, ...post, status: "PUBLISHED" } }),
        prisma.brand.count({ where: org }),
      ]);
      return [
        { label: "Published posts tracked", value: pubs },
        { label: "Brands", value: brands },
        { label: "Report cadence", value: "Daily" },
      ];
    }
    case "/approvals": {
      const [pending, high, decided] = await Promise.all([
        prisma.approval.count({ where: { ...org, ...b, status: "PENDING" } }),
        prisma.approval.count({ where: { ...org, ...b, status: "PENDING", riskLevel: "HIGH" } }),
        prisma.approval.count({ where: { ...org, ...b, status: { in: ["APPROVED", "REJECTED", "EXECUTED"] } } }),
      ]);
      return [
        { label: "Pending", value: pending },
        { label: "High risk pending", value: high },
        { label: "Decided", value: decided },
      ];
    }
    case "/knowledge": {
      const [entries, products, lowStock] = await Promise.all([
        prisma.brandKnowledge.count({ where: { ...org, ...b, isActive: true } }),
        prisma.product.count({ where: { ...org, ...b } }),
        prisma.productInventory.count({ where: { ...org, quantity: { lte: 5 }, ...(brandId ? { product: { brandId } } : {}) } }),
      ]);
      return [
        { label: "Knowledge entries", value: entries },
        { label: "Products", value: products },
        { label: "Low / out of stock", value: lowStock },
      ];
    }
    case "/automations": {
      const [active, failed24h] = await Promise.all([
        prisma.automationWorkflow.count({ where: { ...org, isActive: true } }),
        prisma.automationLog.count({ where: { ...org, status: "FAILED", createdAt: { gte: new Date(Date.now() - 86_400_000) } } }),
      ]);
      const total = await prisma.automationWorkflow.count({ where: org });
      return [
        { label: "Workflows", value: total },
        { label: "Active", value: active },
        { label: "Failures (24h)", value: failed24h },
      ];
    }
    default:
      return [];
  }
}
