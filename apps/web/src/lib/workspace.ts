import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { prisma } from "@aimh/database";
import { ACCOUNT_COOKIE, BRAND_COOKIE } from "./auth/constants";

export interface WorkspaceBrand {
  id: string;
  name: string;
  slug: string;
  primaryColor: string;
  logoUrl: string | null;
  industry: string | null;
}

export interface WorkspaceAccount {
  id: string;
  brandId: string;
  platform: "INSTAGRAM" | "FACEBOOK";
  name: string;
  avatarUrl: string | null;
  status: string;
  isMock: boolean;
}

export interface Workspace {
  brands: WorkspaceBrand[];
  accounts: WorkspaceAccount[];
  /** null = "All brands" */
  selectedBrand: WorkspaceBrand | null;
  /** null = "All accounts" */
  selectedAccount: WorkspaceAccount | null;
}

/**
 * Loads the brands/accounts the user may switch between and resolves the
 * selected brand/account from cookies. Cookie values are always re-validated
 * against the user's organization, so a tampered cookie can never expose
 * another tenant's data.
 */
export const getWorkspace = cache(async (organizationId: string): Promise<Workspace> => {
  const [brands, accounts] = await Promise.all([
    prisma.brand.findMany({
      where: { organizationId, isActive: true },
      select: { id: true, name: true, slug: true, primaryColor: true, logoUrl: true, industry: true },
      orderBy: { name: "asc" },
    }),
    prisma.socialAccount.findMany({
      where: { organizationId, status: { not: "DISCONNECTED" } },
      select: { id: true, brandId: true, platform: true, name: true, avatarUrl: true, status: true, isMock: true },
      orderBy: [{ platform: "asc" }, { name: "asc" }],
    }),
  ]);

  const jar = await cookies();
  const brandId = jar.get(BRAND_COOKIE)?.value;
  const accountId = jar.get(ACCOUNT_COOKIE)?.value;
  const selectedBrand = brands.find((b) => b.id === brandId) ?? null;
  const candidateAccount = accounts.find((a) => a.id === accountId) ?? null;
  const selectedAccount =
    candidateAccount && (!selectedBrand || candidateAccount.brandId === selectedBrand.id) ? candidateAccount : null;

  return { brands, accounts, selectedBrand, selectedAccount };
});
