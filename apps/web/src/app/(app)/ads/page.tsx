import type { Metadata } from "next";
import { prisma } from "@aimh/database";
import { hasPermission } from "@aimh/shared";
import { metaConfigFromEnv } from "@aimh/meta";
import { requireUser } from "@/lib/auth/session";
import { getAdsOverview, listAdApprovals } from "@/lib/services/ads";
import { getWorkspace } from "@/lib/workspace";
import { AdsClient } from "./ads-client";

export const metadata: Metadata = { title: "Ad Campaigns" };

export default async function AdsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("ads:read");
  const orgId = session.user.organizationId;
  const sp = await searchParams;
  const ws = await getWorkspace(orgId);
  const brandId = ws.selectedBrand?.id;

  const [overview, approvals, products] = await Promise.all([
    getAdsOverview(orgId, { days: 14, ...(brandId ? { brandId } : {}) }),
    listAdApprovals(orgId, "PENDING"),
    prisma.product.findMany({
      where: { organizationId: orgId, isActive: true, ...(brandId ? { brandId } : {}), brand: { isActive: true } },
      select: { id: true, name: true, brandId: true },
      orderBy: { name: "asc" },
      take: 200,
    }),
  ]);

  return (
    <AdsClient
      initial={overview}
      initialApprovals={brandId ? approvals.filter((a) => overview.campaigns.some((c) => c.id === a.payload.campaignId)) : approvals}
      initialCampaignId={sp.campaign ?? null}
      brandId={brandId ?? null}
      brands={(brandId ? ws.brands.filter((b) => b.id === brandId) : ws.brands).map((b) => ({ id: b.id, name: b.name }))}
      products={products}
      live={metaConfigFromEnv().mode === "live"}
      notice={{ connected: sp.connected ? Number(sp.connected) : null, error: sp.meta_error ?? null }}
      can={{ manage: hasPermission(session.user.role, "ads:manage"), decide: hasPermission(session.user.role, "approval:decide_financial") }}
    />
  );
}
