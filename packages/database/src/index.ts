import { PrismaClient } from "@prisma/client";

export * from "@prisma/client";

const globalForPrisma = globalThis as unknown as { __aimhPrisma?: PrismaClient };

/**
 * Shared Prisma client. Re-used across hot reloads in development so we
 * don't exhaust PostgreSQL connections.
 */
export const prisma: PrismaClient =
  globalForPrisma.__aimhPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.__aimhPrisma = prisma;
