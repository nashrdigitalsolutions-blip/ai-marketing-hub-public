import "server-only";
import type { Prisma } from "@aimh/database";
import type { AuthSession } from "./auth/session";
import { audit } from "./audit";
import type { RequestMeta } from "./request";

/** Audit helper for inbox actions. */
export function auditInbox(
  session: AuthSession,
  meta: RequestMeta,
  action: string,
  entityType: "conversation" | "message" | "customer",
  entityId: string,
  metadata: Prisma.InputJsonValue = {},
) {
  return audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action,
    entityType,
    entityId,
    metadata,
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
}
