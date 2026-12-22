import { apiHandler, json } from "@/lib/api";
import { listAdApprovals } from "@/lib/services/ads";

export const GET = apiHandler({ permission: "ads:read" }, async ({ session, req }) =>
  json({ approvals: await listAdApprovals(session.user.organizationId, req.nextUrl.searchParams.get("status") === "all" ? "ALL" : "PENDING") }),
);
