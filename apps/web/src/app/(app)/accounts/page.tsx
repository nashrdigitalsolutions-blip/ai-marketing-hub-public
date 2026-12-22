import type { Metadata } from "next";
import { liveConfigProblems, metaConfigFromEnv, META_LOGIN_SCOPES, SCOPE_DESCRIPTIONS } from "@aimh/meta";
import { hasPermission } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { listAccounts } from "@/lib/services/social-accounts";
import { getWorkspace } from "@/lib/workspace";
import { AccountsClient } from "./accounts-client";

export const metadata: Metadata = { title: "Social Accounts" };

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("social:read");
  const orgId = session.user.organizationId;
  const ws = await getWorkspace(orgId);
  const accounts = await listAccounts(orgId, { brandId: ws.selectedBrand?.id });
  const cfg = metaConfigFromEnv();
  const sp = await searchParams;

  const brands = (ws.selectedBrand ? [ws.selectedBrand] : ws.brands).map((b) => ({ id: b.id, name: b.name, primaryColor: b.primaryColor }));

  return (
    <AccountsClient
      accounts={accounts}
      brands={brands}
      allBrands={ws.brands.map((b) => ({ id: b.id, name: b.name }))}
      defaultBrandId={ws.selectedBrand?.id ?? ws.brands[0]?.id ?? null}
      mode={cfg.mode}
      liveProblems={cfg.mode === "live" ? liveConfigProblems(cfg) : []}
      scopes={META_LOGIN_SCOPES.map((s) => ({ scope: s, description: SCOPE_DESCRIPTIONS[s] ?? s }))}
      canConnect={hasPermission(session.user.role, "social:connect")}
      canTogglePublishing={hasPermission(session.user.role, "content:publish")}
      notice={{
        connected: sp.connected ? Number(sp.connected) : null,
        skipped: sp.skipped ? Number(sp.skipped) : null,
        error: sp.meta_error ?? null,
      }}
    />
  );
}
