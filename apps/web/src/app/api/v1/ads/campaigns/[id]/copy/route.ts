import { z } from "zod";
import { apiHandler, json } from "@/lib/api";
import { selectAdCopy } from "@/lib/services/ads";

const schema = z.object({
  primaryText: z.string().trim().min(1).max(2200),
  headline: z.string().trim().min(1).max(255),
  description: z.string().trim().max(255).default(""),
  cta: z.string().trim().max(40).default(""),
});

/** Saves the chosen ad copy on the campaign (a note for Ads Manager; nothing is published). */
export const PUT = apiHandler({ permission: "ads:manage", body: schema }, async ({ session, params, body }) => {
  await selectAdCopy(session.user.organizationId, params.id!, body);
  return json({ ok: true });
});
