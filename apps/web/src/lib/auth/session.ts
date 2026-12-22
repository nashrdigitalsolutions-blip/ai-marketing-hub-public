import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma, type UserRole } from "@aimh/database";
import { generateToken, sha256 } from "@aimh/shared/server";
import { hasPermission, type Permission } from "@aimh/shared";
import { env } from "../env";
import { SESSION_COOKIE } from "./constants";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  organizationId: string;
  organizationName: string;
  currency: string;
}

export interface AuthSession {
  sessionId: string;
  user: SessionUser;
  expiresAt: Date;
}

const LAST_SEEN_UPDATE_MS = 5 * 60_000;

export async function createSession(userId: string, meta: { ip?: string | null; userAgent?: string | null }) {
  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + env.sessionTtlHours * 3_600_000);
  await prisma.session.create({
    data: { userId, tokenHash: sha256(token), expiresAt, ipAddress: meta.ip ?? null, userAgent: meta.userAgent ?? null },
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    priority: "high",
  });
  return { expiresAt };
}

/** Resolves the current session from the httpOnly cookie. Cached per request. */
export const getSession = cache(async (): Promise<AuthSession | null> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token || token.length > 128) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { include: { organization: { select: { name: true, currency: true } } } } },
  });
  if (!session) return null;
  if (session.expiresAt <= new Date() || session.user.status !== "ACTIVE") {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }

  if (Date.now() - session.lastSeenAt.getTime() > LAST_SEEN_UPDATE_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  }

  const u = session.user;
  return {
    sessionId: session.id,
    expiresAt: session.expiresAt,
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      organizationId: u.organizationId,
      organizationName: u.organization.name,
      currency: u.organization.currency,
    },
  };
});

export async function destroyCurrentSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
  jar.delete(SESSION_COOKIE);
}

/** For server components/pages: redirects to /login when unauthenticated. */
export async function requireUser(permission?: Permission): Promise<AuthSession> {
  const session = await getSession();
  if (!session) redirect("/login");
  if (permission && !hasPermission(session.user.role, permission)) redirect("/dashboard?denied=1");
  return session;
}
