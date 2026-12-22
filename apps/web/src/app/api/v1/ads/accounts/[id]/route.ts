import { apiHandler, json } from "@/lib/api";
import { auditAds } from "@/lib/ads-audit";
import { disconnectAdAccount } from "@/lib/services/ads";

/** Disconnects an ad account and deletes its token. Reporting history is kept. */
export const DELETE = apiHandler({ permission: "ads:manage" }, async ({ session, params, meta }) => {
  const r = await disconnectAdAccount(session.user.organizationId, params.id!);
  await auditAds(session, meta, "ad_account.disconnected", "ad_account", params.id!, { name: r.name });
  return json({ ok: true });
});
