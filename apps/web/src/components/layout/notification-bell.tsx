"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CalendarClock, CheckCheck, ClipboardCheck, Flame, Loader2, UserCheck } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

interface Item {
  id: string;
  type: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

const ICONS: Record<string, { icon: React.ElementType; className: string }> = {
  "lead.hot": { icon: Flame, className: "bg-red-50 text-red-600" },
  "lead.assigned": { icon: UserCheck, className: "bg-sky-50 text-sky-600" },
  "task.assigned": { icon: CalendarClock, className: "bg-amber-50 text-amber-700" },
  "task.due": { icon: CalendarClock, className: "bg-amber-50 text-amber-700" },
};

function ago(iso: string) {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Bell with in-app notifications (hot leads, assignments, follow-ups) and pending approvals. */
export function NotificationBell({ unread: initialUnread, approvals }: { unread: number; approvals: number }) {
  const router = useRouter();
  const [unread, setUnread] = React.useState(initialUnread);
  const [items, setItems] = React.useState<Item[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  React.useEffect(() => setUnread(initialUnread), [initialUnread]);

  async function load() {
    setLoading(true);
    try {
      const r = await apiFetch<{ unread: number; notifications: Item[] }>("/api/v1/notifications");
      setItems(r.notifications);
      setUnread(r.unread);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  async function markAll() {
    await apiFetch("/api/v1/notifications/read", { method: "POST", body: { all: true } }).catch(() => null);
    setItems((xs) => xs?.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })) ?? null);
    setUnread(0);
    router.refresh();
  }

  async function open(n: Item) {
    if (!n.readAt) {
      setUnread((u) => Math.max(0, u - 1));
      void apiFetch("/api/v1/notifications/read", { method: "POST", body: { ids: [n.id] } }).catch(() => null);
    }
    if (n.href) router.push(n.href);
  }

  const total = unread + approvals;
  return (
    <DropdownMenu onOpenChange={(o) => o && void load()}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="relative rounded-lg p-2 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
          aria-label={`Notifications: ${unread} unread, ${approvals} pending approvals`}
        >
          <Bell className="h-5 w-5" />
          {total > 0 && (
            <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-none text-white">
              {unread > 0 ? (unread > 9 ? "9+" : unread) : ""}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(92vw,360px)] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold text-slate-900">Notifications</p>
          {unread > 0 && (
            <button type="button" onClick={markAll} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </button>
          )}
        </div>
        {approvals > 0 && (
          <Link href="/approvals" className="flex items-center gap-3 border-b bg-indigo-50/50 px-4 py-3 text-sm hover:bg-indigo-50">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
              <ClipboardCheck className="h-4 w-4" />
            </span>
            <span className="flex-1 font-medium text-slate-800">
              {approvals} approval{approvals === 1 ? "" : "s"} waiting
            </span>
          </Link>
        )}
        <div className="max-h-[60vh] overflow-y-auto">
          {loading && !items ? (
            <div className="flex justify-center p-6 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          ) : !items || items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">You&apos;re all caught up.</p>
          ) : (
            <ul className="divide-y">
              {items.map((n) => {
                const m = ICONS[n.type] ?? { icon: Bell, className: "bg-slate-100 text-slate-600" };
                const Icon = m.icon;
                return (
                  <li key={n.id}>
                    <button type="button" onClick={() => void open(n)} className={cn("flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50", !n.readAt && "bg-primary/[0.03]")}>
                      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", m.className)}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn("block text-sm text-slate-800", !n.readAt && "font-semibold")}>{n.title}</span>
                        {n.body && <span className="block truncate text-xs text-muted-foreground">{n.body}</span>}
                        <span className="text-[11px] text-muted-foreground">{ago(n.createdAt)}</span>
                      </span>
                      {!n.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
