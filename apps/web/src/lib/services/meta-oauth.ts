import "server-only";
import { decryptSecret, encryptSecret, generateToken, safeEqual } from "@aimh/shared/server";

/**
 * OAuth `state` handling. The state and the flow's context (who started it,
 * for which brand) live in a short-lived, httpOnly, AES-GCM encrypted cookie,
 * so they cannot be read or forged by the browser or a third-party site.
 */

export const OAUTH_STATE_TTL_SECONDS = 600;

export interface OAuthFlow {
  state: string;
  organizationId: string;
  userId: string;
  brandId: string;
  accountId?: string;
  /** "ads" connects ad accounts; default connects Pages and Instagram accounts. */
  purpose?: "social" | "ads";
  expiresAt: number;
}

export function createOAuthFlow(input: Omit<OAuthFlow, "state" | "expiresAt">, now = Date.now()) {
  const flow: OAuthFlow = { ...input, state: generateToken(24), expiresAt: now + OAUTH_STATE_TTL_SECONDS * 1000 };
  return { flow, cookieValue: encryptSecret(JSON.stringify(flow)) };
}

export type OAuthFlowError = "missing" | "invalid" | "expired" | "state_mismatch" | "wrong_user";

export function readOAuthFlow(
  cookieValue: string | undefined,
  returnedState: string | null,
  session: { userId: string; organizationId: string },
  now = Date.now(),
): { ok: true; flow: OAuthFlow } | { ok: false; error: OAuthFlowError } {
  if (!cookieValue) return { ok: false, error: "missing" };
  let flow: OAuthFlow;
  try {
    flow = JSON.parse(decryptSecret(cookieValue)) as OAuthFlow;
  } catch {
    return { ok: false, error: "invalid" };
  }
  if (flow.expiresAt < now) return { ok: false, error: "expired" };
  if (!returnedState || !safeEqual(flow.state, returnedState)) return { ok: false, error: "state_mismatch" };
  if (flow.userId !== session.userId || flow.organizationId !== session.organizationId) return { ok: false, error: "wrong_user" };
  return { ok: true, flow };
}
