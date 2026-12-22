import { apiHandler, json } from "@/lib/api";
import { actorOf } from "@/lib/crm-audit";
import { listNotifications } from "@/lib/services/crm";

/** The signed-in user's notifications (hot leads, assignments, follow-ups due). */
export const GET = apiHandler({}, async ({ session }) => {
  return json(await listNotifications(actorOf(session)));
});
