import type { Metadata } from "next";
import { addDaysToKey, addMonthsToKey, dayKey, hasPermission, monthGridKeys, startOfWeekKey, zonedTimeToUtc } from "@aimh/shared";
import { requireUser } from "@/lib/auth/session";
import { getOrgTimezone, listPosts } from "@/lib/services/posts";
import { listAccounts } from "@/lib/services/social-accounts";
import { getWorkspace } from "@/lib/workspace";
import { CalendarClient, type CalendarView } from "./calendar-client";

export const metadata: Metadata = { title: "Content Calendar" };

const VIEWS: CalendarView[] = ["month", "week", "day", "list"];

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("content:read");
  const orgId = session.user.organizationId;
  const sp = await searchParams;
  const [ws, timeZone] = await Promise.all([getWorkspace(orgId), getOrgTimezone(orgId)]);

  const today = dayKey(new Date(), timeZone);
  const view: CalendarView = VIEWS.includes(sp.view as CalendarView) ? (sp.view as CalendarView) : "month";
  const anchor = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && !Number.isNaN(Date.parse(sp.date)) ? sp.date : today;

  let keys: string[];
  if (view === "month") {
    const [y, m] = anchor.split("-").map(Number);
    keys = monthGridKeys(y!, m!);
  } else if (view === "week") {
    const start = startOfWeekKey(anchor);
    keys = Array.from({ length: 7 }, (_, i) => addDaysToKey(start, i));
  } else if (view === "day") {
    keys = [anchor];
  } else {
    keys = Array.from({ length: 30 }, (_, i) => addDaysToKey(anchor, i));
  }
  const from = zonedTimeToUtc(`${keys[0]}T00:00`, timeZone);
  const to = zonedTimeToUtc(`${addDaysToKey(keys[keys.length - 1]!, 1)}T00:00`, timeZone);
  const brandId = ws.selectedBrand?.id;

  const [posts, approved, failed, accounts] = await Promise.all([
    listPosts(orgId, { brandId, from, to, take: 500 }),
    listPosts(orgId, { brandId, statuses: ["APPROVED"], take: 50 }),
    listPosts(orgId, { brandId, statuses: ["FAILED"], take: 20 }),
    listAccounts(orgId),
  ]);

  return (
    <CalendarClient
      view={view}
      anchor={anchor}
      today={today}
      keys={keys}
      prevDate={view === "month" ? addMonthsToKey(`${anchor.slice(0, 7)}-01`, -1) : addDaysToKey(anchor, view === "week" ? -7 : view === "day" ? -1 : -30)}
      nextDate={view === "month" ? addMonthsToKey(`${anchor.slice(0, 7)}-01`, 1) : addDaysToKey(anchor, view === "week" ? 7 : view === "day" ? 1 : 30)}
      posts={posts}
      unscheduled={approved.filter((p) => !p.scheduledAt)}
      failed={failed}
      accounts={accounts.map((a) => ({
        id: a.id,
        brandId: a.brandId,
        platform: a.platform,
        name: a.name,
        status: a.status,
        tokenStatus: a.tokenStatus,
        isMock: a.isMock,
        publishEnabled: a.publishEnabled,
        needsReconnect: a.needsReconnect,
      }))}
      timeZone={timeZone}
      can={{
        write: hasPermission(session.user.role, "content:write"),
        publish: hasPermission(session.user.role, "content:publish"),
        approve: hasPermission(session.user.role, "approval:decide"),
      }}
    />
  );
}
