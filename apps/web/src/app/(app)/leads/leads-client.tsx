"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Flame,
  Loader2,
  Plus,
  Search,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react";
import { LEAD_SOURCE_VALUES, LEAD_STATUS_LABELS, LEAD_STATUS_VALUES, zonedTimeToUtc } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { SimulatedBadge } from "@/components/simulated-badge";
import { errorText } from "@/components/content/post-shared";
import { agoLabel } from "@/components/inbox/inbox-shared";
import {
  CATEGORY_META,
  CategoryBadge,
  DUE_TONE,
  LeadStatusBadge,
  PriorityDot,
  ScoreBadge,
  TaskSourceBadge,
  dueLabel,
  money,
  sourceLabel,
  toLocalInput,
  type BrandLite,
  type LeadListItem,
  type ProductLite,
  type TeamMember,
} from "@/components/crm/crm-shared";
import { LeadSheet } from "@/components/crm/lead-sheet";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

interface Summary {
  open: number;
  hot: number;
  followUpsDue: number;
  newThisWeek: number;
}
interface ListState {
  leads: LeadListItem[];
  total: number;
  page: number;
  pages: number;
  summary: Summary;
}
interface TaskRow {
  id: string;
  title: string;
  dueAt: string;
  status: string;
  priority: number;
  source: string;
  leadId: string | null;
  assignedTo: { id: string; name: string } | null;
  lead: { id: string; name: string; category: string; score: number; status: string } | null;
  brand: { id: string; name: string; primaryColor: string | null };
}
interface TasksState {
  tasks: TaskRow[];
  counts: { mine: number; overdue: number; today: number; all: number };
}

type Filters = {
  q: string;
  scope: "open" | "all" | "closed";
  status: string;
  category: string[];
  source: string;
  assignee: string;
  followUp: string;
  sort: string;
  page: number;
};

const DEFAULT_FILTERS: Filters = { q: "", scope: "open", status: "", category: [], source: "", assignee: "", followUp: "", sort: "score", page: 1 };

function toParams(f: Filters, brandId: string | null, accountId: string | null, withPage = true) {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  p.set("scope", f.scope);
  if (f.status) p.set("status", f.status);
  if (f.category.length) p.set("category", f.category.join(","));
  if (f.source) p.set("source", f.source);
  if (f.assignee) p.set("assignee", f.assignee);
  if (f.followUp) p.set("followUp", f.followUp);
  p.set("sort", f.sort);
  if (withPage) p.set("page", String(f.page));
  if (brandId) p.set("brandId", brandId);
  if (accountId) p.set("accountId", accountId);
  return p;
}

export function LeadsClient(props: {
  initial: ListState;
  initialTasks: TasksState;
  initialTab: "leads" | "tasks";
  initialTaskView: string;
  initialLeadId: string | null;
  brandId: string | null;
  accountId: string | null;
  timeZone: string;
  team: TeamMember[];
  brands: BrandLite[];
  products: ProductLite[];
  can: { write: boolean; manage: boolean };
}) {
  const { brandId, accountId, timeZone, team, can } = props;
  const [tab, setTab] = React.useState(props.initialTab);
  const [data, setData] = React.useState<ListState>(props.initial);
  const [filters, setFilters] = React.useState<Filters>(DEFAULT_FILTERS);
  const [loading, setLoading] = React.useState(false);
  const [openLead, setOpenLead] = React.useState<string | null>(props.initialLeadId);
  const [newOpen, setNewOpen] = React.useState(false);
  const [tasks, setTasks] = React.useState<TasksState>(props.initialTasks);
  const [taskView, setTaskView] = React.useState<string>(props.initialTaskView);
  const first = React.useRef(true);
  const closeLead = React.useCallback(() => setOpenLead(null), []);

  const load = React.useCallback(
    async (f: Filters) => {
      setLoading(true);
      try {
        const r = await apiFetch<ListState>(`/api/v1/leads?${toParams(f, brandId, accountId)}`);
        setData(r);
      } catch (err) {
        toast.error(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [brandId, accountId],
  );

  const loadTasks = React.useCallback(
    async (view: string) => {
      try {
        const p = new URLSearchParams({ view });
        if (brandId) p.set("brandId", brandId);
        setTasks(await apiFetch<TasksState>(`/api/v1/tasks?${p}`));
      } catch (err) {
        toast.error(errorText(err));
      }
    },
    [brandId],
  );

  // Debounced reload on filter changes (search typing included).
  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void load(filters), filters.q ? 300 : 0);
    return () => clearTimeout(t);
  }, [filters, load]);

  // Keep ?lead= and ?tab= in the URL so a lead can be linked from notifications.
  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (openLead) url.searchParams.set("lead", openLead);
    else url.searchParams.delete("lead");
    if (tab === "tasks") url.searchParams.set("tab", "tasks");
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }, [openLead, tab]);

  const refreshAll = React.useCallback(() => {
    void load(filters);
    void loadTasks(taskView);
  }, [filters, load, loadTasks, taskView]);

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v, page: k === "page" ? (v as number) : 1 }));
  const toggleCategory = (c: string) => set("category", filters.category.includes(c) ? filters.category.filter((x) => x !== c) : [...filters.category, c]);
  const activeFilters = filters.status || filters.category.length || filters.source || filters.assignee || filters.followUp || filters.q || filters.scope !== "open";
  const anyMock = data.leads.some((l) => l.isMock);

  return (
    <div>
      <PageHeader
        eyebrow={anyMock ? <SimulatedBadge label="Includes simulated leads" /> : undefined}
        title="CRM & Leads"
        description="Leads are created and scored by the lead agent from DMs and comments. Only details customers share themselves are saved."
        actions={
          <>
            {can.manage && (
              <Button variant="outline" asChild>
                <a href={`/api/v1/leads/export?${toParams(filters, brandId, accountId, false)}`} download>
                  <Download className="h-4 w-4" /> Export CSV
                </a>
              </Button>
            )}
            {can.write && (
              <Button onClick={() => setNewOpen(true)}>
                <UserPlus className="h-4 w-4" /> New lead
              </Button>
            )}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Open leads" value={String(data.summary.open)} icon={Users} tone="indigo" />
        <KpiCard label="Hot leads" value={String(data.summary.hot)} icon={Flame} tone="rose" hint="Score 70 or more" />
        <KpiCard label="Follow-ups due" value={String(data.summary.followUpsDue)} icon={CalendarClock} tone="amber" hint="Today or overdue" />
        <KpiCard label="New this week" value={String(data.summary.newThisWeek)} icon={Sparkles} tone="emerald" />
      </div>

      <div className="mb-4 flex items-center gap-1 border-b" role="tablist">
        {(
          [
            ["leads", "Leads", data.total],
            ["tasks", "Follow-ups", tasks.counts.today],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn("-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition", tab === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {label}
            <span className={cn("ml-2 rounded-full px-1.5 py-0.5 text-[11px]", tab === key ? "bg-primary/10" : "bg-secondary")}>{count}</span>
          </button>
        ))}
      </div>

      {tab === "leads" ? (
        <>
          {/* Filters */}
          <div className="mb-4 flex flex-col gap-3 rounded-xl border bg-white p-3 shadow-sm">
            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={filters.q} onChange={(e) => set("q", e.target.value)} placeholder="Search name, phone, email or product" className="pl-9" aria-label="Search leads" />
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
                {(["HOT", "WARM", "COLD"] as const).map((c) => {
                  const m = CATEGORY_META[c]!;
                  const on = filters.category.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleCategory(c)}
                      className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm transition", on ? m.className + " font-medium" : "bg-white hover:bg-slate-50")}
                    >
                      <span className={cn("h-2 w-2 rounded-full", m.dot)} /> {m.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
              <NativeSelect
                aria-label="Status"
                value={filters.status || `scope:${filters.scope}`}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v.startsWith("scope:")) setFilters((f) => ({ ...f, scope: v.slice(6) as Filters["scope"], status: "", page: 1 }));
                  else setFilters((f) => ({ ...f, status: v, scope: "all", page: 1 }));
                }}
              >
                <option value="scope:open">All open</option>
                {LEAD_STATUS_VALUES.map((s) => (
                  <option key={s} value={s}>
                    {LEAD_STATUS_LABELS[s]}
                  </option>
                ))}
                <option value="scope:closed">Won or lost</option>
                <option value="scope:all">Everything</option>
              </NativeSelect>
              <NativeSelect aria-label="Source" value={filters.source} onChange={(e) => set("source", e.target.value)}>
                <option value="">Any source</option>
                {LEAD_SOURCE_VALUES.map((s) => (
                  <option key={s} value={s}>
                    {sourceLabel(s)}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect aria-label="Assigned to" value={filters.assignee} onChange={(e) => set("assignee", e.target.value)}>
                <option value="">Anyone</option>
                <option value="me">Assigned to me</option>
                <option value="unassigned">Unassigned</option>
                {team.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect aria-label="Follow-up" value={filters.followUp} onChange={(e) => set("followUp", e.target.value)}>
                <option value="">Any follow-up</option>
                <option value="overdue">Overdue</option>
                <option value="today">Due today</option>
                <option value="week">Due this week</option>
                <option value="none">No follow-up set</option>
              </NativeSelect>
              <NativeSelect aria-label="Sort" value={filters.sort} onChange={(e) => set("sort", e.target.value)}>
                <option value="score">Highest score</option>
                <option value="recent">Recent activity</option>
                <option value="followup">Next follow-up</option>
                <option value="created">Newest</option>
              </NativeSelect>
              {activeFilters ? (
                <Button variant="ghost" onClick={() => setFilters(DEFAULT_FILTERS)}>
                  Clear filters
                </Button>
              ) : (
                <span className="hidden xl:block" />
              )}
            </div>
          </div>

          <div className={cn("overflow-hidden rounded-xl border bg-white shadow-sm transition-opacity", loading && "opacity-60")}>
            {data.leads.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-16 text-center">
                <div className="rounded-2xl bg-primary/10 p-4 text-primary">
                  <Users className="h-6 w-6" />
                </div>
                <p className="mt-3 font-medium text-slate-900">{activeFilters ? "No leads match these filters" : "No leads yet"}</p>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                  {activeFilters ? "Try clearing a filter." : "When customers ask about prices, stock or ordering, the lead agent adds them here automatically."}
                </p>
              </div>
            ) : (
              <>
                {/* Desktop table */}
                <table className="hidden w-full text-sm lg:table">
                  <thead className="border-b bg-slate-50/70 text-left text-xs font-medium text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Lead</th>
                      <th className="px-3 py-2.5 font-medium">Score</th>
                      <th className="px-3 py-2.5 font-medium">Interest</th>
                      <th className="px-3 py-2.5 font-medium">Status</th>
                      <th className="px-3 py-2.5 font-medium">Owner</th>
                      <th className="px-3 py-2.5 font-medium">Last contact</th>
                      <th className="px-4 py-2.5 font-medium">Follow-up</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.leads.map((l) => {
                      const due = dueLabel(l.nextFollowUpAt, timeZone);
                      return (
                        <tr key={l.id} onClick={() => setOpenLead(l.id)} className="cursor-pointer transition hover:bg-slate-50/80">
                          <td className="max-w-[260px] px-4 py-3">
                            <button type="button" className="block max-w-full text-left" onClick={(e) => (e.stopPropagation(), setOpenLead(l.id))}>
                              <span className="block truncate font-medium text-slate-900 hover:text-primary">{l.name}</span>
                              <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: l.brand.primaryColor ?? "#6366f1" }} />
                                {l.brand.name} · {sourceLabel(l.source)}
                                {l.isMock && <span className="text-amber-700">· sim</span>}
                              </span>
                            </button>
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <ScoreBadge score={l.score} category={l.category} />
                              <CategoryBadge category={l.category} />
                            </div>
                          </td>
                          <td className="max-w-[200px] px-3 py-3">
                            <span className="block truncate text-slate-700">{l.productInterest ?? "—"}</span>
                            {l.openValue > 0 && <span className="text-xs text-muted-foreground">{money(l.openValue, "PKR", true)} in deals</span>}
                          </td>
                          <td className="px-3 py-3">
                            <LeadStatusBadge status={l.status} />
                          </td>
                          <td className="px-3 py-3 text-slate-700">{l.assignedTo?.name ?? <span className="text-muted-foreground">Unassigned</span>}</td>
                          <td className="px-3 py-3 text-muted-foreground">{l.lastInteractionAt ? agoLabel(l.lastInteractionAt) : "—"}</td>
                          <td className={cn("px-4 py-3 text-sm", DUE_TONE[due.tone])}>{["WON", "LOST"].includes(l.status) ? <span className="text-muted-foreground">—</span> : due.text}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {/* Mobile cards */}
                <ul className="divide-y lg:hidden">
                  {data.leads.map((l) => {
                    const due = dueLabel(l.nextFollowUpAt, timeZone);
                    return (
                      <li key={l.id}>
                        <button type="button" onClick={() => setOpenLead(l.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50">
                          <ScoreBadge score={l.score} category={l.category} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-slate-900">{l.name}</span>
                              <LeadStatusBadge status={l.status} />
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
                              {l.productInterest ?? "No product yet"} · {l.brand.name}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                              <CategoryBadge category={l.category} />
                              {!["WON", "LOST"].includes(l.status) && <span className={DUE_TONE[due.tone]}>{due.text}</span>}
                            </div>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs text-muted-foreground">
              <span>
                {data.total} lead{data.total === 1 ? "" : "s"}
                {loading && <Loader2 className="ml-2 inline h-3 w-3 animate-spin" />}
              </span>
              {data.pages > 1 && (
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7" disabled={filters.page <= 1} onClick={() => set("page", filters.page - 1)} aria-label="Previous page">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span>
                    Page {data.page} of {data.pages}
                  </span>
                  <Button variant="ghost" size="icon" className="h-7 w-7" disabled={filters.page >= data.pages} onClick={() => set("page", filters.page + 1)} aria-label="Next page">
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <TasksPanel
          state={tasks}
          view={taskView}
          timeZone={timeZone}
          canWrite={can.write}
          onView={(v) => {
            setTaskView(v);
            void loadTasks(v);
          }}
          onOpenLead={setOpenLead}
          onChanged={refreshAll}
        />
      )}

      <LeadSheet leadId={openLead} onClose={closeLead} onChanged={refreshAll} timeZone={timeZone} team={team} products={props.products} can={can} />
      <NewLeadDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        brands={props.brands}
        defaultBrandId={brandId}
        team={team}
        timeZone={timeZone}
        onCreated={(id) => {
          refreshAll();
          setOpenLead(id);
        }}
      />
    </div>
  );
}

const TASK_VIEWS: { key: string; label: string; count?: keyof TasksState["counts"] }[] = [
  { key: "mine", label: "Mine", count: "mine" },
  { key: "today", label: "Due today", count: "today" },
  { key: "overdue", label: "Overdue", count: "overdue" },
  { key: "all", label: "All open", count: "all" },
  { key: "upcoming", label: "Upcoming" },
  { key: "done", label: "Done" },
];

function TasksPanel({
  state,
  view,
  timeZone,
  canWrite,
  onView,
  onOpenLead,
  onChanged,
}: {
  state: TasksState;
  view: string;
  timeZone: string;
  canWrite: boolean;
  onView: (v: string) => void;
  onOpenLead: (id: string) => void;
  onChanged: () => void;
}) {
  const [pending, setPending] = React.useState<string | null>(null);
  async function toggle(t: TaskRow) {
    setPending(t.id);
    try {
      await apiFetch(`/api/v1/tasks/${t.id}`, { method: "PATCH", body: { status: t.status === "OPEN" ? "DONE" : "OPEN" } });
      toast.success(t.status === "OPEN" ? "Task completed" : "Task reopened");
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setPending(null);
    }
  }
  return (
    <div className="rounded-xl border bg-white shadow-sm">
      <div className="flex gap-1.5 overflow-x-auto border-b p-3">
        {TASK_VIEWS.map((v) => (
          <button
            key={v.key}
            onClick={() => onView(v.key)}
            className={cn(
              "shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition",
              view === v.key ? "bg-primary text-white" : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
              v.key === "overdue" && state.counts.overdue > 0 && view !== v.key && "text-red-700",
            )}
          >
            {v.label}
            {v.count && <span className="ml-1.5 opacity-80">{state.counts[v.count]}</span>}
          </button>
        ))}
      </div>
      {state.tasks.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-14 text-center">
          <div className="rounded-2xl bg-emerald-50 p-4 text-emerald-600">
            <Check className="h-6 w-6" />
          </div>
          <p className="mt-3 font-medium text-slate-900">Nothing here</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Follow-ups are created automatically when a lead turns hot or its follow-up date arrives.</p>
        </div>
      ) : (
        <ul className="divide-y">
          {state.tasks.map((t) => {
            const due = dueLabel(t.dueAt, timeZone);
            const done = t.status !== "OPEN";
            return (
              <li key={t.id} className="flex items-start gap-3 px-4 py-3">
                <button
                  type="button"
                  disabled={!canWrite || pending === t.id || t.status === "CANCELLED"}
                  onClick={() => toggle(t)}
                  className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition", done ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 hover:border-primary")}
                  aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
                >
                  {pending === t.id ? <Loader2 className="h-3 w-3 animate-spin text-slate-500" /> : done && <Check className="h-3 w-3" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm font-medium text-slate-800", done && "font-normal text-muted-foreground line-through")}>{t.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <PriorityDot priority={t.priority} />
                    <span className={done ? "" : DUE_TONE[due.tone]}>{t.status === "CANCELLED" ? "Cancelled" : done ? "Done" : due.text}</span>
                    {t.lead && (
                      <button type="button" onClick={() => onOpenLead(t.lead!.id)} className="inline-flex items-center gap-1 text-primary hover:underline">
                        · {t.lead.name}
                        <CategoryBadge category={t.lead.category} className="ml-1" />
                      </button>
                    )}
                    <span>· {t.brand.name}</span>
                    {t.assignedTo && <span>· {t.assignedTo.name}</span>}
                    <TaskSourceBadge source={t.source} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function NewLeadDialog({
  open,
  onOpenChange,
  brands,
  defaultBrandId,
  team,
  timeZone,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  brands: BrandLite[];
  defaultBrandId: string | null;
  team: TeamMember[];
  timeZone: string;
  onCreated: (id: string) => void;
}) {
  const blank = React.useCallback(
    () => ({
      brandId: defaultBrandId ?? brands[0]?.id ?? "",
      name: "",
      phone: "",
      email: "",
      productInterest: "",
      budget: "",
      purchaseTimeframe: "",
      source: "MANUAL",
      assignedToId: "",
      nextFollowUpAt: toLocalInput(new Date(Date.now() + 86400_000).toISOString(), timeZone),
      consentStatus: "UNKNOWN",
      notes: "",
    }),
    [brands, defaultBrandId, timeZone],
  );
  const [f, setF] = React.useState(blank);
  const [errors, setErrors] = React.useState<Record<string, string[] | undefined>>({});
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) {
      setF(blank());
      setErrors({});
    }
  }, [open, blank]);
  const set = (k: keyof ReturnType<typeof blank>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((v) => ({ ...v, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const r = await apiFetch<{ lead: { id: string } }>("/api/v1/leads", {
        method: "POST",
        body: {
          ...f,
          assignedToId: f.assignedToId || null,
          nextFollowUpAt: f.nextFollowUpAt ? zonedTimeToUtc(f.nextFollowUpAt, timeZone).toISOString() : null,
        },
      });
      toast.success("Lead added");
      onOpenChange(false);
      onCreated(r.lead.id);
    } catch (err) {
      const details = (err as { details?: Record<string, string[]> }).details;
      if (details) setErrors(details);
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const err = (k: string) => errors[k]?.[0] && <p className="mt-1 text-xs text-red-600">{errors[k]![0]}</p>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogTitle>New lead</DialogTitle>
        <DialogDescription>Only record details the customer shared with you for this purchase.</DialogDescription>
        <form onSubmit={submit} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="n-name">Name</Label>
            <Input id="n-name" value={f.name} onChange={set("name")} required maxLength={120} className="mt-1" autoFocus />
            {err("name")}
          </div>
          <div>
            <Label htmlFor="n-brand">Brand</Label>
            <NativeSelect id="n-brand" value={f.brandId} onChange={set("brandId")} className="mt-1">
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div>
            <Label htmlFor="n-source">Source</Label>
            <NativeSelect id="n-source" value={f.source} onChange={set("source")} className="mt-1">
              {LEAD_SOURCE_VALUES.map((s) => (
                <option key={s} value={s}>
                  {sourceLabel(s)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div>
            <Label htmlFor="n-phone">Phone</Label>
            <Input id="n-phone" value={f.phone} onChange={set("phone")} inputMode="tel" maxLength={30} placeholder="0300 1234567" className="mt-1" />
            {err("phone")}
          </div>
          <div>
            <Label htmlFor="n-email">Email</Label>
            <Input id="n-email" type="email" value={f.email} onChange={set("email")} maxLength={200} className="mt-1" />
            {err("email")}
          </div>
          <div>
            <Label htmlFor="n-interest">Product interest</Label>
            <Input id="n-interest" value={f.productInterest} onChange={set("productInterest")} maxLength={200} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="n-budget">Budget (if shared)</Label>
            <Input id="n-budget" value={f.budget} onChange={set("budget")} maxLength={100} className="mt-1" />
          </div>
          <div>
            <Label htmlFor="n-assign">Assign to</Label>
            <NativeSelect id="n-assign" value={f.assignedToId} onChange={set("assignedToId")} className="mt-1">
              <option value="">Unassigned</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div>
            <Label htmlFor="n-follow">First follow-up</Label>
            <Input id="n-follow" type="datetime-local" value={f.nextFollowUpAt} onChange={set("nextFollowUpAt")} className="mt-1" />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="n-consent">Consent to be contacted</Label>
            <NativeSelect id="n-consent" value={f.consentStatus} onChange={set("consentStatus")} className="mt-1">
              <option value="UNKNOWN">Unknown</option>
              <option value="GRANTED">Granted</option>
              <option value="DENIED">Denied</option>
            </NativeSelect>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="n-notes">Notes</Label>
            <Textarea id="n-notes" value={f.notes} onChange={set("notes")} maxLength={4000} rows={2} className="mt-1" />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !f.name.trim() || !f.brandId}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add lead
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
