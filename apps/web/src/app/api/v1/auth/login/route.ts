import { prisma } from "@aimh/database";
import { loginSchema } from "@aimh/shared";
import { burnPasswordCheck, verifyPassword } from "@aimh/shared/server";
import { ApiError, apiHandler, errors, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createSession } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { rateLimit, resetRateLimit } from "@/lib/rate-limit";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const GENERIC = "Invalid email or password";

export const POST = apiHandler(
  { auth: false, body: loginSchema, rateLimit: { key: "login-ip", limit: env.rateLimitLoginPerMinute } },
  async ({ body, meta }) => {
    const emailKey = `login-email:${body.email}`;
    if (!rateLimit(emailKey, env.rateLimitLoginPerMinute).ok) throw errors.tooMany("Too many attempts for this account. Try again in a minute.");

    const user = await prisma.user.findUnique({ where: { email: body.email } });
    if (!user) {
      await burnPasswordCheck(body.password);
      throw errors.unauthorized(GENERIC);
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ApiError(423, "locked", "Account temporarily locked after repeated failed sign-ins. Try again later.");
    }

    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= MAX_FAILED_ATTEMPTS;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: lock ? 0 : failed,
          lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil,
        },
      });
      await audit({
        organizationId: user.organizationId,
        userId: user.id,
        action: lock ? "auth.account_locked" : "auth.login_failed",
        entityType: "user",
        entityId: user.id,
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
      throw errors.unauthorized(GENERIC);
    }

    if (user.status !== "ACTIVE") throw errors.forbidden("This account is disabled. Contact your workspace admin.");

    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    resetRateLimit(emailKey);
    await createSession(user.id, { ip: meta.ip, userAgent: meta.userAgent });
    await audit({
      organizationId: user.organizationId,
      userId: user.id,
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });

    return json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  },
);
