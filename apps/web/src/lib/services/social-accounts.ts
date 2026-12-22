import "server-only";
import { prisma, type SocialAccount } from "@aimh/database";
import {
  computeTokenStatus,
  createGraphClient,
  daysUntil,
  liveConfigProblems,
  MetaApiError,
  MockMetaClient,
  type MetaConfig,
  type MetaConnectedAsset,
} from "@aimh/meta";
import { decryptSecret, encryptSecret } from "@aimh/shared/server";
import { errors } from "../errors";

/**
 * Social account operations, always scoped to the caller's organization.
 * Access tokens are encrypted before storage and never leave this module:
 * the DTO below is the only shape sent to the browser.
 */

function hasUsableToken(a: Pick<SocialAccount, "status" | "accessTokenEncrypted" | "isMock">) {
  if (a.status === "DISCONNECTED") return false;
  // Seeded/simulated accounts carry a simulated token without storing one.
  return Boolean(a.accessTokenEncrypted) || a.isMock;
}

export function toAccountDto(a: SocialAccount, now = new Date()) {
  const tokenStatus = computeTokenStatus(hasUsableToken(a), a.tokenExpiresAt, now);
  const needsReconnect = a.status !== "CONNECTED" || tokenStatus === "EXPIRED" || tokenStatus === "EXPIRING" || tokenStatus === "MISSING";
  return {
    id: a.id,
    brandId: a.brandId,
    platform: a.platform,
    externalId: a.externalId,
    name: a.name,
    username: a.username,
    avatarUrl: a.avatarUrl,
    followers: a.followers,
    status: a.status === "CONNECTED" && tokenStatus === "EXPIRED" ? ("EXPIRED" as const) : a.status,
    tokenStatus,
    tokenExpiresAt: a.tokenExpiresAt?.toISOString() ?? null,
    tokenDaysLeft: daysUntil(a.tokenExpiresAt, now),
    tokenCheckedAt: a.tokenCheckedAt?.toISOString() ?? null,
    scopes: a.scopes,
    isMock: a.isMock,
    publishEnabled: a.publishEnabled,
    parentExternalId: a.parentExternalId,
    lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
    lastError: a.lastError,
    needsReconnect,
  };
}
export type SocialAccountDto = ReturnType<typeof toAccountDto>;

export async function listAccounts(organizationId: string, opts: { brandId?: string | null } = {}) {
  const accounts = await prisma.socialAccount.findMany({
    where: { organizationId, ...(opts.brandId ? { brandId: opts.brandId } : {}), brand: { isActive: true } },
    orderBy: [{ platform: "asc" }, { name: "asc" }],
  });
  return accounts.map((a) => toAccountDto(a));
}

export async function getAccount(organizationId: string, id: string) {
  const account = await prisma.socialAccount.findFirst({ where: { id, organizationId } });
  if (!account) throw errors.notFound("Social account not found");
  return account;
}

export interface ConnectResult {
  connected: SocialAccountDto[];
  skipped: { name: string; platform: string; reason: string }[];
}

/**
 * Stores the accounts returned by Meta (or the mock) against one brand.
 * An account already connected to a different brand is skipped rather than
 * moved, so one brand's data can never silently flow into another's.
 */
export async function saveConnectedAssets(
  organizationId: string,
  brandId: string,
  assets: MetaConnectedAsset[],
  opts: { isMock: boolean },
): Promise<ConnectResult> {
  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId, isActive: true }, select: { id: true } });
  if (!brand) throw errors.notFound("Brand not found");

  const result: ConnectResult = { connected: [], skipped: [] };
  const now = new Date();
  for (const asset of assets) {
    const existing = await prisma.socialAccount.findUnique({
      where: { organizationId_platform_externalId: { organizationId, platform: asset.platform, externalId: asset.externalId } },
    });
    if (existing && existing.brandId !== brandId && existing.status !== "DISCONNECTED") {
      result.skipped.push({ name: asset.name, platform: asset.platform, reason: "Already connected to another brand. Disconnect it there first." });
      continue;
    }
    const data = {
      brandId,
      name: asset.name,
      username: asset.username,
      avatarUrl: asset.avatarUrl,
      followers: asset.followers,
      status: "CONNECTED" as const,
      tokenStatus: computeTokenStatus(true, asset.tokenExpiresAt, now),
      accessTokenEncrypted: encryptSecret(asset.accessToken),
      tokenExpiresAt: asset.tokenExpiresAt,
      scopes: asset.scopes,
      isMock: opts.isMock,
      parentExternalId: asset.parentExternalId,
      lastError: null,
      tokenCheckedAt: now,
      lastSyncedAt: now,
    };
    const saved = existing
      ? await prisma.socialAccount.update({
          where: { id: existing.id },
          // A previously disconnected account comes back selected for publishing.
          data: { ...data, ...(existing.status === "DISCONNECTED" ? { publishEnabled: true } : {}) },
        })
      : await prisma.socialAccount.create({
          data: { ...data, organizationId, platform: asset.platform, externalId: asset.externalId, publishEnabled: true },
        });
    result.connected.push(toAccountDto(saved, now));
  }
  return result;
}

/** Mock-mode connection: simulates Meta returning the brand's Page and linked Instagram account. */
export async function connectMock(organizationId: string, brandId: string, reconnectAccountId?: string): Promise<ConnectResult> {
  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId, isActive: true } });
  if (!brand) throw errors.notFound("Brand not found");
  let assets = new MockMetaClient().simulateConnection(brand);
  if (reconnectAccountId) {
    const account = await getAccount(organizationId, reconnectAccountId);
    if (account.brandId !== brand.id) throw errors.badRequest("That account belongs to a different brand");
    const template = assets.find((a) => a.platform === account.platform)!;
    // Keep the account's identity; only the simulated token is renewed.
    assets = [{ ...template, externalId: account.externalId, name: account.name, username: account.username, parentExternalId: account.parentExternalId }];
  }
  return saveConnectedAssets(organizationId, brandId, assets, { isMock: true });
}

export async function disconnectAccount(organizationId: string, id: string) {
  const account = await getAccount(organizationId, id);
  const updated = await prisma.socialAccount.update({
    where: { id: account.id },
    data: {
      status: "DISCONNECTED",
      tokenStatus: "MISSING",
      accessTokenEncrypted: null, // the stored token is destroyed, not just hidden
      tokenExpiresAt: null,
      publishEnabled: false,
      lastError: null,
    },
  });
  return toAccountDto(updated);
}

export async function setPublishEnabled(organizationId: string, id: string, publishEnabled: boolean) {
  const account = await getAccount(organizationId, id);
  if (publishEnabled && account.status === "DISCONNECTED") throw errors.badRequest("Reconnect this account before publishing to it");
  return toAccountDto(await prisma.socialAccount.update({ where: { id: account.id }, data: { publishEnabled } }));
}

/**
 * Re-validates one account's token (mock: by expiry date; live: with Meta's
 * /debug_token) and records the outcome. Never throws for an invalid token.
 */
export async function checkAccountHealth(organizationId: string, id: string, cfg: MetaConfig) {
  const account = await getAccount(organizationId, id);
  if (account.status === "DISCONNECTED") return { account: toAccountDto(account), ok: false, message: "Account is disconnected" };

  const now = new Date();
  let isValid: boolean;
  let message: string | undefined;
  let expiresAt = account.tokenExpiresAt;
  let scopes = account.scopes;

  if (account.isMock || !account.accessTokenEncrypted) {
    const r = new MockMetaClient(() => now).inspectToken(hasUsableToken(account), account.tokenExpiresAt, account.scopes);
    isValid = r.isValid;
    message = r.error;
  } else {
    const problems = liveConfigProblems(cfg);
    if (problems.length > 0) {
      return { account: toAccountDto(account), ok: false, message: `Live Meta mode is not configured: ${problems.join(", ")}` };
    }
    try {
      const r = await createGraphClient(cfg).inspectToken(decryptSecret(account.accessTokenEncrypted));
      isValid = r.isValid;
      message = r.error;
      expiresAt = r.expiresAt;
      if (r.scopes.length > 0) scopes = r.scopes;
    } catch (err) {
      if (err instanceof MetaApiError && err.isTokenError) {
        isValid = false;
        message = err.message;
      } else {
        // Meta unreachable: record the problem but don't mark the token bad.
        const msg = err instanceof Error ? err.message : "Unknown error";
        const updated = await prisma.socialAccount.update({ where: { id: account.id }, data: { lastError: `Health check failed: ${msg}`, tokenCheckedAt: now } });
        return { account: toAccountDto(updated, now), ok: false, message: `Could not reach Meta: ${msg}` };
      }
    }
  }

  const tokenStatus = isValid ? computeTokenStatus(true, expiresAt, now) : "EXPIRED";
  const updated = await prisma.socialAccount.update({
    where: { id: account.id },
    data: {
      status: isValid ? "CONNECTED" : "EXPIRED",
      tokenStatus,
      tokenExpiresAt: expiresAt,
      scopes,
      tokenCheckedAt: now,
      lastError: isValid ? null : (message ?? "Token is no longer valid"),
    },
  });
  return { account: toAccountDto(updated, now), ok: isValid, message: isValid ? undefined : message };
}
