import { markNotificationsSchema } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { actorOf } from "@/lib/crm-audit";
import { markNotifications } from "@/lib/services/crm";

/** { ids: [...] } or { all: true } */
export const POST = apiHandler({ body: markNotificationsSchema }, async ({ session, body }) => {
  return json(await markNotifications(actorOf(session), body));
});
