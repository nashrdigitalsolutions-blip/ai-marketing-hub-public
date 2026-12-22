import "server-only";
import type { Prisma } from "@aimh/database";
import type { AuthSession } from "./auth/session";
import { audit } from "./audit";
import type { RequestMeta } from "./request";
import type { Actor } from "./services/crm";

export function actorOf(session: AuthSession): Actor {
  return { id: session.user.id, role: session.user.role, organizationId: session.user.organizationId };
}

/** Audit helper for CRM actions. Contact details are never written to the audit log. */
export function auditCrm(
  session: AuthSession,
  meta: RequestMeta,
  action: string,
  entityType: "lead" | "task" | "opportunity",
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
