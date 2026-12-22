import { prisma } from "@aimh/database";
import { registerSchema, slugify } from "@aimh/shared";
import { hashPassword } from "@aimh/shared/server";
import { apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createSession } from "@/lib/auth/session";
import { env } from "@/lib/env";

/** Creates a new organization (tenant) with the caller as its OWNER. */
export const POST = apiHandler(
  { auth: false, body: registerSchema, rateLimit: { key: "register", limit: 5 } },
  async ({ body, meta }) => {
    if (!env.allowRegistration) throw errors.forbidden("Registration is disabled on this server.");

    const exists = await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
    if (exists) throw errors.conflict("An account with this email already exists.");

    const base = slugify(body.organizationName) || "workspace";
    let slug = base;
    for (let i = 2; await prisma.organization.findUnique({ where: { slug }, select: { id: true } }); i++) slug = `${base}-${i}`;

    const passwordHash = await hashPassword(body.password);
    const { org, user } = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: body.organizationName, slug } });
      const user = await tx.user.create({
        data: { organizationId: org.id, email: body.email, name: body.name, passwordHash, role: "OWNER", lastLoginAt: new Date() },
      });
      return { org, user };
    });

    await createSession(user.id, { ip: meta.ip, userAgent: meta.userAgent });
    await audit({
      organizationId: org.id,
      userId: user.id,
      action: "organization.created",
      entityType: "organization",
      entityId: org.id,
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });

    return json({ user: { id: user.id, name: user.name, email: user.email, role: user.role }, organization: { id: org.id, name: org.name } }, 201);
  },
);
