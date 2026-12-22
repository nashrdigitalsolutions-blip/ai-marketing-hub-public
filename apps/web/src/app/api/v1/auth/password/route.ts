import { prisma } from "@aimh/database";
import { changePasswordSchema } from "@aimh/shared";
import { hashPassword, verifyPassword } from "@aimh/shared/server";
import { apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";

/** Changes the caller's password and signs out every other session. */
export const POST = apiHandler(
  { body: changePasswordSchema, rateLimit: { key: "password-change", limit: 5 } },
  async ({ session, body, meta }) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    if (!(await verifyPassword(body.currentPassword, user.passwordHash))) {
      throw errors.badRequest("Current password is incorrect");
    }
    if (body.currentPassword === body.newPassword) throw errors.badRequest("New password must be different");

    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } }),
      prisma.session.deleteMany({ where: { userId: user.id, id: { not: session.sessionId } } }),
    ]);
    await audit({
      organizationId: user.organizationId,
      userId: user.id,
      action: "auth.password_changed",
      entityType: "user",
      entityId: user.id,
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });
    return json({ ok: true });
  },
);
