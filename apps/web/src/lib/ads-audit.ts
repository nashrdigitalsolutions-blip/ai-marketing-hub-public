import "server-only";
import type { Prisma } from "@aimh/database";
import type { AuthSession } from "./auth/session";
import { audit } from "./audit";
import type { RequestMeta } from "./request";
import type { Actor } from "./services/ads";

export const actorOf = (session: AuthSession): Actor => ({ organizationId: session.user.organizationId, userId: session.user.id, role: session.user.role });

/** Audit helper for ads actions. Amounts are recorded; tokens never are. */
export function auditAds(session: AuthSession, meta: RequestMeta, action: string, entityType: "campaign" | "ad_account" | "approval" | "brand", entityId: string, metadata: Prisma.InputJsonValue = {}) {
  return audit({ organizationId: session.user.organizationId, userId: session.user.id, action, entityType, entityId, metadata, ipAddress: meta.ip, userAgent: meta.userAgent });
}
