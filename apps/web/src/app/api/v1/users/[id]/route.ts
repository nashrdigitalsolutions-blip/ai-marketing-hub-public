import { prisma } from "@aimh/database";
import { canAssignRole, canManageUser, updateUserSchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";

async function loadTarget(orgId: string, id: string) {
  // Tenant isolation: the lookup is always scoped to the caller's organization.
  const target = await prisma.user.findFirst({ where: { id, organizationId: orgId } });
  if (!target) throw errors.notFound("User not found");
  return target;
}

export const PATCH = apiHandler({ permission: "users:manage", body: updateUserSchema }, async ({ session, body, params, meta }) => {
  const target = await loadTarget(session.user.organizationId, params.id!);
  if (target.id === session.user.id) throw errors.badRequest("You cannot change your own role or status");
  if (!canManageUser(session.user.role, target.role)) throw errors.forbidden("You cannot manage this user");
  if (body.role && !canAssignRole(session.user.role, body.role)) throw errors.forbidden("You cannot assign this role");

  const updated = await prisma.user.update({
    where: { id: target.id },
    data: { role: body.role, status: body.status, name: body.name },
    select: { id: true, name: true, email: true, role: true, status: true, lastLoginAt: true, createdAt: true },
  });
  if (body.status === "DISABLED" || body.role) {
    // Force re-authentication so new permissions take effect immediately.
    await prisma.session.deleteMany({ where: { userId: target.id } });
  }
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "user.updated",
    entityType: "user",
    entityId: target.id,
    metadata: { changes: body, previousRole: target.role, previousStatus: target.status },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ user: updated });
});

/** Users are disabled rather than hard-deleted to preserve the audit trail. */
export const DELETE = apiHandler({ permission: "users:manage" }, async ({ session, params, meta }) => {
  const target = await loadTarget(session.user.organizationId, params.id!);
  if (target.id === session.user.id) throw errors.badRequest("You cannot remove yourself");
  if (!canManageUser(session.user.role, target.role)) throw errors.forbidden("You cannot manage this user");
  await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { status: "DISABLED" } }),
    prisma.session.deleteMany({ where: { userId: target.id } }),
  ]);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "user.disabled",
    entityType: "user",
    entityId: target.id,
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ ok: true });
});
