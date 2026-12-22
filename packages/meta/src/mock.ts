import { randomBytes, createHash } from "node:crypto";
import { FACEBOOK_PAGE_SCOPES, INSTAGRAM_SCOPES } from "./scopes";
import type { MetaConnectedAsset, TokenInspection } from "./types";

/** Simulated tokens last as long as real long-lived user tokens. */
export const MOCK_TOKEN_DAYS = 60;

function stableNumber(seed: string, min: number, max: number): number {
  const n = createHash("sha256").update(seed).digest().readUInt32BE(0);
  return min + (n % (max - min + 1));
}

/**
 * Mock Social API used when META_MODE=mock. It mirrors what a real connection
 * returns (one Facebook Page with a linked Instagram account) so every screen
 * works without Meta access. Everything it produces is flagged `isMock`.
 */
export class MockMetaClient {
  constructor(private readonly now: () => Date = () => new Date()) {}

  simulateConnection(brand: { name: string; slug: string }): MetaConnectedAsset[] {
    const handle = brand.slug.replace(/-/g, "");
    const expiresAt = new Date(this.now().getTime() + MOCK_TOKEN_DAYS * 86_400_000);
    const pageId = `mock_facebook_${brand.slug}`;
    return [
      {
        platform: "FACEBOOK",
        externalId: pageId,
        name: brand.name,
        username: handle,
        avatarUrl: null,
        followers: stableNumber(pageId, 3000, 18000),
        accessToken: `mock_${randomBytes(18).toString("hex")}`,
        tokenExpiresAt: expiresAt,
        scopes: [...FACEBOOK_PAGE_SCOPES],
        parentExternalId: null,
      },
      {
        platform: "INSTAGRAM",
        externalId: `mock_instagram_${brand.slug}`,
        name: `@${handle}`,
        username: handle,
        avatarUrl: null,
        followers: stableNumber(`ig_${brand.slug}`, 8000, 42000),
        accessToken: `mock_${randomBytes(18).toString("hex")}`,
        tokenExpiresAt: expiresAt,
        scopes: [...INSTAGRAM_SCOPES],
        parentExternalId: pageId,
      },
    ];
  }

  /** A simulated token is valid until its stored expiry. */
  inspectToken(hasToken: boolean, expiresAt: Date | null, scopes: string[]): TokenInspection {
    if (!hasToken) return { isValid: false, expiresAt, scopes, error: "No token stored" };
    const expired = expiresAt !== null && expiresAt.getTime() <= this.now().getTime();
    return { isValid: !expired, expiresAt, scopes, error: expired ? "Simulated token expired" : undefined };
  }
}
