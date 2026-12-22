import { prisma } from "@aimh/database";
import { updateKnowledgeSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { getKnowledge } from "@/lib/services/brands";

export const PATCH = apiHandler({ permission: "brand:write", body: updateKnowledgeSchema }, async ({ session, params, body, meta }) => {
  const existing = await getKnowledge(session.user.organizationId, params.id!);
  const entry = await prisma.brandKnowledge.update({ where: { id: existing.id }, data: body });
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "knowledge.updated",
    entityType: "brand_knowledge",
    entityId: entry.id,
    metadata: { fields: Object.keys(body) },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ entry });
});

export const DELETE = apiHandler({ permission: "brand:write" }, async ({ session, params, meta }) => {
  const existing = await getKnowledge(session.user.organizationId, params.id!);
  await prisma.brandKnowledge.delete({ where: { id: existing.id } });
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "knowledge.deleted",
    entityType: "brand_knowledge",
    entityId: existing.id,
    metadata: { brandId: existing.brandId, type: existing.type, title: existing.title },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ ok: true });
});
