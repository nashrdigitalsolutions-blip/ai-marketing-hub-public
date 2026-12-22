import { apiHandler, json } from "@/lib/api";
import { getReport } from "@/lib/services/analytics";

export const GET = apiHandler({ permission: "analytics:read" }, async ({ session, params }) => json({ report: await getReport(session.user.organizationId, params.id!) }));
