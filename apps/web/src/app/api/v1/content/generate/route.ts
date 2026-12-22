import { generateContentSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { generateContent } from "@/lib/services/content-ai";
import { getOrgTimezone } from "@/lib/services/posts";

/** Generates grounded content. Nothing is saved until the user saves a draft. */
export const POST = apiHandler(
  { permission: "content:write", body: generateContentSchema, rateLimit: { key: "ai-generate", limit: 20 } },
  async ({ session, body, meta }) => {
    const orgId = session.user.organizationId;
    const result = await generateContent(orgId, body, await getOrgTimezone(orgId));
    await audit({
      organizationId: orgId,
      userId: session.user.id,
      action: "content.generated",
      entityType: "brand",
      entityId: body.brandId,
      metadata: { kind: body.kind, language: body.language, simulated: result.simulated, model: result.model, warnings: result.warnings.length },
      ipAddress: meta.ip,
      userAgent: meta.userAgent,
    });
    return json(result);
  },
);
