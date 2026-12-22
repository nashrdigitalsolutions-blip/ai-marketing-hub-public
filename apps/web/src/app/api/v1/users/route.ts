import { prisma } from "@aimh/database";
import { canAssignRole, createUserSchema } from "@aimh/shared";
import { hashPassword } from "@aimh/shared/server";
import { apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";

const publicUser = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

export const GET = apiHandler({ permission: "users:read" }, async ({ session }) => {
  const users = await prisma.user.findMany({
    where: { organizationId: session.user.organizationId },
    select: publicUser,
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
  return json({ users });
});

export const POST = apiHandler({ permission: "users:manage", body: createUserSchema }, async ({ session, body, meta }) => {
  if (!canAssignRole(session.user.role, body.role)) throw errors.forbidden("You cannot assign this role");
  if (await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } })) {
    throw errors.conflict("A user with this email already exists");
  }
  const user = await prisma.user.create({
    data: {
      organizationId: session.user.organizationId,
      name: body.name,
      email: body.email,
      role: body.role,
      passwordHash: await hashPassword(body.password),
    },
    select: publicUser,
  });
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "user.created",
    entityType: "user",
    entityId: user.id,
    metadata: { role: user.role, email: user.email },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ user }, 201);
});
