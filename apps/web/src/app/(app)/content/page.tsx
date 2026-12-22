import type { Metadata } from "next";
import { prisma } from "@aimh/database";
import { aiConfigFromEnv } from "@aimh/ai";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { getOrgTimezone, getPost, listPosts, postCounts } from "@/lib/services/posts";
import { listAccounts } from "@/lib/services/social-accounts";
import { getWorkspace } from "@/lib/workspace";
import { ContentStudio } from "./content-client";

export const metadata: Metadata = { title: "Content Studio" };

export default async function ContentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("content:read");
  const orgId = session.user.organizationId;
  const ws = await getWorkspace(orgId);
  const sp = await searchParams;
  const brandIds = ws.brands.map((b) => b.id);

  const [timeZone, posts, counts, accounts, products, brandRows] = await Promise.all([
    getOrgTimezone(orgId),
    listPosts(orgId, { brandId: ws.selectedBrand?.id, take: 150 }),
    postCounts(orgId, ws.selectedBrand?.id),
    listAccounts(orgId),
    prisma.product.findMany({ where: { organizationId: orgId, brandId: { in: brandIds }, isActive: true }, select: { id: true, name: true, brandId: true }, orderBy: { name: "asc" } }),
    prisma.brand.findMany({ where: { id: { in: brandIds } }, select: { id: true, defaultLanguage: true } }),
  ]);

  let initialPost = null;
  if (sp.post) {
    initialPost = await getPost(orgId, sp.post).catch(() => null);
  }
  const ai = aiConfigFromEnv();
  const languages = Object.fromEntries(brandRows.map((b) => [b.id, b.defaultLanguage]));

  return (
    <ContentStudio
      brands={ws.brands.map((b) => ({ id: b.id, name: b.name, primaryColor: b.primaryColor, defaultLanguage: languages[b.id] ?? "en" }))}
      defaultBrandId={ws.selectedBrand?.id ?? ws.brands[0]?.id ?? null}
      products={products}
      accounts={accounts.map((a) => ({
        id: a.id,
        brandId: a.brandId,
        platform: a.platform,
        name: a.name,
        status: a.status,
        tokenStatus: a.tokenStatus,
        isMock: a.isMock,
        publishEnabled: a.publishEnabled,
        needsReconnect: a.needsReconnect,
      }))}
      posts={posts}
      counts={counts}
      initialPost={initialPost}
      timeZone={timeZone}
      ai={{ provider: ai.provider, model: ai.model }}
      can={{
        write: hasPermission(session.user.role, "content:write"),
        publish: hasPermission(session.user.role, "content:publish"),
        approve: hasPermission(session.user.role, "approval:decide"),
      }}
    />
  );
}
