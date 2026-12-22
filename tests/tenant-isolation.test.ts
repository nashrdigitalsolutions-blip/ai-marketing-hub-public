/**
 * Database-backed checks that dashboard queries never leak data across
 * tenants. Requires the dev database with seed data (`npm run setup`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@aimh/database";
import { getDashboardData } from "@/lib/dashboard";

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("tenant isolation", () => {
  let demo: { id: string };
  let rival: { id: string };
  let demoBrandId: string;

  beforeAll(async () => {
    demo = await prisma.organization.findUniqueOrThrow({ where: { slug: "demo-agency" } });
    rival = await prisma.organization.findUniqueOrThrow({ where: { slug: "rival-tenant" } });
    demoBrandId = (await prisma.brand.findFirstOrThrow({ where: { organizationId: demo.id } })).id;
  });
  afterAll(() => prisma.$disconnect());

  it("only returns the tenant's own brands and accounts", async () => {
    const rivalData = await getDashboardData({ organizationId: rival.id });
    expect(rivalData.brandComparison.map((b) => b.name)).toEqual(["Rival Brand"]);
    expect(rivalData.accountHealth.every((a) => a.brandName === "Rival Brand")).toBe(true);
    expect(rivalData.kpis.postsPublished).toBe(0);
    expect(rivalData.kpis.adSpend).toBe(0);
  });

  it("returns nothing when a tenant passes another tenant's brand id", async () => {
    const leaked = await getDashboardData({ organizationId: rival.id, brandId: demoBrandId });
    expect(leaked.kpis.reach).toBe(0);
    expect(leaked.kpis.newLeads).toBe(0);
    expect(leaked.inbox).toHaveLength(0);
    expect(leaked.approvals).toHaveLength(0);
    expect(leaked.upcoming).toHaveLength(0);
    expect(leaked.accountHealth).toHaveLength(0);
  });

  it("scopes a brand filter to that brand only", async () => {
    const all = await getDashboardData({ organizationId: demo.id });
    const one = await getDashboardData({ organizationId: demo.id, brandId: demoBrandId });
    expect(one.kpis.reach).toBeGreaterThan(0);
    expect(one.kpis.reach).toBeLessThan(all.kpis.reach);
    expect(one.brandComparison).toHaveLength(0);
  });

  it("has row level security enabled on every table", async () => {
    const rows = await prisma.$queryRaw<{ tablename: string; rowsecurity: boolean }[]>`
      SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    expect(rows.length).toBeGreaterThanOrEqual(22);
    expect(rows.filter((r) => !r.rowsecurity)).toEqual([]);
  });
});
