import { Prisma, prisma } from "@aimh/database";
import { updateOrganizationSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";

const select = { id: true, name: true, slug: true, timezone: true, currency: true, adSpendDailyLimit: true, createdAt: true } as const;

export const GET = apiHandler({ permission: "settings:read" }, async ({ session }) => {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: session.user.organizationId }, select });
  return json({ organization: { ...org, adSpendDailyLimit: Number(org.adSpendDailyLimit) } });
});

export const PATCH = apiHandler({ permission: "settings:write", body: updateOrganizationSchema }, async ({ session, body, meta }) => {
  const org = await prisma.organization.update({
    where: { id: session.user.organizationId },
    data: {
      name: body.name,
      timezone: body.timezone,
      currency: body.currency,
      adSpendDailyLimit: body.adSpendDailyLimit !== undefined ? new Prisma.Decimal(body.adSpendDailyLimit) : undefined,
    },
    select,
  });
  await audit({
    organizationId: org.id,
    userId: session.user.id,
    action: "organization.updated",
    entityType: "organization",
    entityId: org.id,
    metadata: body,
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ organization: { ...org, adSpendDailyLimit: Number(org.adSpendDailyLimit) } });
});
