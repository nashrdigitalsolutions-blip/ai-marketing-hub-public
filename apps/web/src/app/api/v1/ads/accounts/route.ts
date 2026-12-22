import { apiHandler, json } from "@/lib/api";
import { listAdAccounts } from "@/lib/services/ads";

export const GET = apiHandler({ permission: "ads:read" }, async ({ session, req }) =>
  json({ accounts: await listAdAccounts(session.user.organizationId, req.nextUrl.searchParams.get("brandId")) }),
);
