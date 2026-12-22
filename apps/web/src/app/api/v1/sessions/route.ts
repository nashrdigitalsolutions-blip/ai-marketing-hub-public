import { prisma } from "@aimh/database";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";

export const GET = apiHandler({}, async ({ session }) => {
  const sessions = await prisma.session.findMany({
    where: { userId: session.user.id, expiresAt: { gt: new Date() } },
    select: { id: true, ipAddress: true, userAgent: true, createdAt: true, lastSeenAt: true, expiresAt: true },
    orderBy: { lastSeenAt: "desc" },
  });
  return json({ sessions: sessions.map((s) => ({ ...s, current: s.id === session.sessionId })) });
});

/** Signs out every session except the current one. */
export const DELETE = apiHandler({}, async ({ session, meta }) => {
  const { count } = await prisma.session.deleteMany({ where: { userId: session.user.id, id: { not: session.sessionId } } });
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "auth.sessions_revoked",
    metadata: { count },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ revoked: count });
});
