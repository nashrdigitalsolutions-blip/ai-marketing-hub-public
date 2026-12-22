import { createKnowledgeSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createKnowledge, listKnowledge } from "@/lib/services/brands";

export const GET = apiHandler({ permission: "brand:read" }, async ({ session, params }) => {
  return json({ knowledge: await listKnowledge(session.user.organizationId, params.id!) });
});

export const POST = apiHandler({ permission: "brand:write", body: createKnowledgeSchema }, async ({ session, params, body, meta }) => {
  const entry = await createKnowledge(session.user.organizationId, params.id!, body);
  await audit({
    organizationId: session.user.organizationId,
    userId: session.user.id,
    action: "knowledge.created",
    entityType: "brand_knowledge",
    entityId: entry.id,
    metadata: { brandId: params.id!, type: entry.type, title: entry.title },
    ipAddress: meta.ip,
    userAgent: meta.userAgent,
  });
  return json({ entry }, 201);
});
