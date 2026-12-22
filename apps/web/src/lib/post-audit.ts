import "server-only";
import type { Prisma } from "@aimh/database";
import type { AuthSession } from "./auth/session";
import { audit } from "./audit";
import type { RequestMeta } from "./request";

/** Audit helper for post actions. */
export function auditPost(
  session: AuthSession,
  meta: RequestMeta,
  action: string,
  postId: string,
  metadata: Prisma.InputJsonValue = {},
) {
  return audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action,
    entityType: "post",
    entityId: postId,
    metadata,
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
}
