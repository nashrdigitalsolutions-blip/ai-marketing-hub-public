import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { createGraphClient, liveConfigProblems, MetaApiError, metaConfigFromEnv } from "@aimh/meta";
import { hasPermission } from "@aimh/shared";
import { audit } from "@/lib/audit";
import { META_OAUTH_COOKIE } from "@/lib/auth/constants";
import { getSession } from "@/lib/auth/session";
import { metaFromHeaders } from "@/lib/request";
import { getAccount, saveConnectedAssets } from "@/lib/services/social-accounts";
import { readOAuthFlow } from "@/lib/services/meta-oauth";
import { saveLiveAdAccounts, syncAdAccount } from "@/lib/services/ads";

/** Meta redirects here after the consent dialog. Always ends with a redirect back to /accounts. */
export async function GET(req: NextRequest) {
  let page = "/accounts";
  const back = (params: Record<string, string>) => {
    const url = new URL(page, req.nextUrl.origin);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return NextResponse.redirect(url);
  };

  const session = await getSession();
  if (!session) return NextResponse.redirect(new URL("/login", req.nextUrl.origin));

  const jar = await cookies();
  const cookieValue = jar.get(META_OAUTH_COOKIE)?.value;
  jar.delete({ name: META_OAUTH_COOKIE, path: "/api/v1/meta" }); // single use

  const q = req.nextUrl.searchParams;
  const checked = readOAuthFlow(cookieValue, q.get("state"), { userId: session.user.id, organizationId: session.user.organizationId });
  if (!checked.ok) return back({ meta_error: checked.error });
  const { flow } = checked;
  const isAds = flow.purpose === "ads";
  if (isAds) page = "/ads";
  if (!hasPermission(session.user.role, isAds ? "ads:manage" : "social:connect")) return back({ meta_error: "forbidden" });

  if (q.get("error")) return back({ meta_error: q.get("error_reason") === "user_denied" ? "cancelled" : "denied" });
  const code = q.get("code");
  if (!code) return back({ meta_error: "missing_code" });

  const cfg = metaConfigFromEnv();
  if (cfg.mode !== "live" || liveConfigProblems(cfg).length > 0) return back({ meta_error: "not_configured" });

  const meta = metaFromHeaders(req.headers);
  try {
    const graph = createGraphClient(cfg);
    const user = await graph.exchangeCodeForLongLivedToken(code);
    const scopes = await graph.getGrantedScopes(user.accessToken);
    if (isAds) {
      if (!scopes.includes("ads_read")) return back({ meta_error: "ads_not_granted" });
      const saved = await saveLiveAdAccounts(flow.organizationId, flow.brandId, user, scopes, cfg);
      if (saved.saved.length === 0) return back({ meta_error: saved.skipped.length ? "ad_accounts_skipped" : "no_ad_accounts" });
      await audit({
        organizationId: flow.organizationId,
        userId: session.user.id,
        action: "ad_account.connected",
        entityType: "brand",
        entityId: flow.brandId,
        metadata: { mode: "live", accounts: saved.saved.length, skipped: saved.skipped.length, scopes },
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
      for (const id of saved.saved) await syncAdAccount(flow.organizationId, id).catch((e) => console.error("[ads] first sync failed", (e as Error).message));
      return back({ connected: String(saved.saved.length), skipped: String(saved.skipped.length) });
    }
    let assets = await graph.listConnectableAssets(user.accessToken, scopes);
    if (assets.length === 0) return back({ meta_error: "no_pages" });

    if (flow.accountId) {
      const account = await getAccount(flow.organizationId, flow.accountId);
      assets = assets.filter((a) => a.platform === account.platform && a.externalId === account.externalId);
      if (assets.length === 0) return back({ meta_error: "account_not_granted" });
    }

    const result = await saveConnectedAssets(flow.organizationId, flow.brandId, assets, { isMock: false });
    // Ask Meta to deliver webhooks for each connected Page. A failure must not
    // undo the connection, so it is only logged.
    const connectedPages = new Set(result.connected.filter((a) => a.platform === "FACEBOOK").map((a) => a.externalId));
    for (const page of assets.filter((a) => a.platform === "FACEBOOK" && connectedPages.has(a.externalId))) {
      await graph
        .subscribePage(page.externalId, page.accessToken)
        .catch((e) => console.error("[meta] Page webhook subscription failed", page.externalId, (e as Error).message));
    }
    await audit({
      organizationId: flow.organizationId,
      userId: session.user.id,
      action: flow.accountId ? "social_account.reconnected" : "social_account.connected",
      entityType: "brand",
      entityId: flow.brandId,
      metadata: { mode: "live", accounts: result.connected.map((a) => `${a.platform}:${a.name}`), skipped: result.skipped.length, scopes },
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });
    return back({ connected: String(result.connected.length), skipped: String(result.skipped.length) });
  } catch (err) {
    const detail = err instanceof MetaApiError ? `${err.code ?? err.status}: ${err.message}` : (err as Error).message;
    console.error("[meta] OAuth callback failed", detail);
    await audit({
      organizationId: flow.organizationId,
      userId: session.user.id,
      action: isAds ? "ad_account.connect_failed" : "social_account.connect_failed",
      entityType: "brand",
      entityId: flow.brandId,
      metadata: { detail },
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });
    return back({ meta_error: "exchange_failed" });
  }
}
