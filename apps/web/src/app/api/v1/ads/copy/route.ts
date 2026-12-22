import { z } from "zod";
import { adCopyRequestSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { generateAdCopy } from "@/lib/services/ads";

const schema = adCopyRequestSchema.and(z.object({ campaignId: z.string().min(1).nullable().optional() }));

/** Grounded ad copy variants and creative ideas, checked for unsupported claims. */
export const POST = apiHandler({ permission: "ads:manage", body: schema, rateLimit: { key: "ads-copy", limit: 20 } }, async ({ session, body }) =>
  json(await generateAdCopy(session.user.organizationId, body)),
);
