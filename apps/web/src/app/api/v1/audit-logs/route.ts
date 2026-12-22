import { prisma } from "@aimh/database";
import { apiHandler, json } from "@/lib/api";

export const GET = apiHandler({ permission: "audit:read" }, async ({ session, req }) => {
  const take = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 50));
  const logs = await prisma.auditLog.findMany({
    where: { organizationId: session.user.organizationId },
    include: { user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take,
  });
  return json({ logs });
});
