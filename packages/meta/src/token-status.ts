export type TokenStatusValue = "VALID" | "EXPIRING" | "EXPIRED" | "MISSING";

/** Tokens expiring within this window are flagged so they can be reconnected in time. */
export const TOKEN_EXPIRY_WARNING_DAYS = 7;

/**
 * Derives a token's health from what we store. `hasToken` false means there
 * is nothing to use (never connected, or disconnected).
 */
export function computeTokenStatus(hasToken: boolean, expiresAt: Date | null, now: Date = new Date()): TokenStatusValue {
  if (!hasToken) return "MISSING";
  if (!expiresAt) return "VALID";
  const ms = expiresAt.getTime() - now.getTime();
  if (ms <= 0) return "EXPIRED";
  if (ms <= TOKEN_EXPIRY_WARNING_DAYS * 86_400_000) return "EXPIRING";
  return "VALID";
}

/** Whole days until expiry (negative once expired); null when the token never expires. */
export function daysUntil(expiresAt: Date | null, now: Date = new Date()): number | null {
  if (!expiresAt) return null;
  return Math.floor((expiresAt.getTime() - now.getTime()) / 86_400_000);
}
