import { apiHandler, json } from "@/lib/api";
import { syncAdAccount } from "@/lib/services/ads";

/** Pulls the latest campaigns and daily insights, then re-runs the analysis. */
export const POST = apiHandler({ permission: "ads:manage", rateLimit: { key: "ads-sync", limit: 20 } }, async ({ session, params }) =>
  json(await syncAdAccount(session.user.organizationId, params.id!)),
);
