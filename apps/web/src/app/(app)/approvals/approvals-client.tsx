"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlarmClock, Check, CheckCheck, ChevronLeft, ChevronRight, History, Inbox, Loader2, Search, ShieldAlert, X } from "lucide-react";
import { APPROVAL_TYPES, FINANCIAL_APPROVAL_TYPES, type ApprovalTypeName } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { errorText } from "@/components/content/post-shared";
import { ApprovalSheet } from "@/components/approvals/approval-sheet";
import { AgentLabel, ago, ApprovalStatusBadge, expiresIn, RiskBadge, TYPE_META, TypeIcon } from "@/components/approvals/approval-shared";
import type { listApprovals } from "@/lib/services/approvals";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

type ListData = Awaited<ReturnType<typeof listApprovals>>;
type Item = ListData["items"][number];
type View = "pending" | "history" | "all";

const VIEWS: { key: View; label: string; icon: typeof Inbox }[] = [
  { key: "pending", label: "Pending", icon: Inbox },
  { key: "history", label: "History", icon: History },
  { key: "all", label: "All", icon: CheckCheck },
];

const bulkable = (i: Item) => i.status === "PENDING" && i.canDecide && !i.financial && i.riskLevel !== "HIGH";

export function ApprovalsClient(props: { initial: ListData; brandId: string | null; brandName: string | null; openId: string | null; can: { bulk: boolean; financial: boolean } }) {
  const router = useRouter();
  const [data, setData] = React.useState(props.initial);
  const [view, setView] = React.useState<View>("pending");
  const [type, setType] = React.useState<ApprovalTypeName | null>(null);
  const [risk, setRisk] = React.useState<"" | "HIGH" | "MEDIUM" | "LOW">("");
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(props.openId);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = React.useState<"approve" | "reject" | null>(null);
  const first = React.useRef(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    const sp = new URLSearchParams({ view, page: String(page), limit: "25" });
    if (type) sp.set("type", type);
    if (risk) sp.set("risk", risk);
    if (q.trim()) sp.set("q", q.trim());
    if (props.brandId) sp.set("brandId", props.brandId);
    try {
      setData(await apiFetch<ListData>(`/api/v1/approvals?${sp}`));
      setSelected(new Set());
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [view, page, type, risk, q, props.brandId]);

  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void load(), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const closeSheet = React.useCallback(() => {
    setOpenId(null);
    if (props.openId) router.replace("/approvals", { scroll: false });
  }, [props.openId, router]);

  const onChanged = React.useCallback(() => {
    void load();
    router.refresh();
  }, [load, router]);

  async function bulk(decision: "approve" | "reject") {
    setBulkBusy(decision);
    try {
      const r = await apiFetch<{ succeeded: number; failed: number; results: { ok: boolean; message: string }[] }>("/api/v1/approvals/bulk", {
        method: "POST",
        body: { ids: [...selected], decision },
      });
      if (r.failed) toast.warning(`${r.succeeded} done, ${r.failed} failed: ${r.results.find((x) => !x.ok)?.message ?? ""}`);
      else toast.success(`${r.succeeded} request${r.succeeded === 1 ? "" : "s"} ${decision === "approve" ? "approved" : "rejected"}.`);
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBulkBusy(null);
    }
  }

  const s = data.summary;
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  const selectable = data.items.filter(bulkable);

  return (
    <div>
      <PageHeader
        title="Approval Center"
        description={`Every request that needs a person: content, AI replies, offers, ad launches and budget changes${props.brandName ? ` for ${props.brandName}` : " across all brands"}. Routine low-risk work runs on its own; money and promises to customers always wait here.`}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Waiting for a decision" value={String(s.pending)} icon={Inbox} tone="indigo" />
        <KpiCard label="High risk" value={String(s.highRisk)} icon={ShieldAlert} tone="rose" />
        <KpiCard label="Expire within 24 h" value={String(s.expiringSoon)} icon={AlarmClock} tone="amber" />
        <KpiCard label="Decided in the last 24 h" value={String(s.decidedLast24h)} icon={CheckCheck} tone="emerald" />
      </div>

      <Card className="mt-6 p-3 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {VIEWS.map((v) => (
              <button
                key={v.key}
                onClick={() => {
                  setView(v.key);
                  setPage(1);
                }}
                className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition", view === v.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
              >
                <v.icon className="h-3.5 w-3.5" /> {v.label}
                {v.key === "pending" && s.pending > 0 && <span className="rounded-full bg-primary/10 px-1.5 text-[11px] text-primary">{s.pending}</span>}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={risk}
              onChange={(e) => {
                setRisk(e.target.value as typeof risk);
                setPage(1);
              }}
              aria-label="Risk"
              className="h-9 rounded-md border bg-white px-2 text-sm"
            >
              <option value="">Any risk</option>
              <option value="HIGH">High risk</option>
              <option value="MEDIUM">Medium risk</option>
              <option value="LOW">Low risk</option>
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search requests"
                className="h-9 w-full pl-8 sm:w-56"
              />
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <TypeChip active={type === null} onClick={() => (setType(null), setPage(1))} label="All types" />
          {APPROVAL_TYPES.map((t) => (
            <TypeChip key={t} active={type === t} onClick={() => (setType(t), setPage(1))} label={TYPE_META[t].label} count={s.pendingByType[t]} />
          ))}
        </div>
      </Card>

      {props.can.bulk && view !== "history" && selectable.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border bg-white px-3 py-2 text-sm">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={selected.size > 0 && selected.size === selectable.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((i) => i.id)) : new Set())}
            />
            {selected.size ? `${selected.size} selected` : "Select low-risk requests"}
          </label>
          <span className="text-xs text-muted-foreground">Financial and high-risk requests are decided one at a time.</span>
          {selected.size > 0 && (
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void bulk("reject")} disabled={bulkBusy !== null}>
                {bulkBusy === "reject" ? <Loader2 className="animate-spin" /> : <X />} Reject
              </Button>
              <Button size="sm" onClick={() => void bulk("approve")} disabled={bulkBusy !== null}>
                {bulkBusy === "approve" ? <Loader2 className="animate-spin" /> : <Check />} Approve
              </Button>
            </div>
          )}
        </div>
      )}

      <div className={cn("mt-3 space-y-2 transition-opacity", loading && "opacity-60")}>
        {data.items.length === 0 ? (
          <Card className="grid place-items-center px-6 py-14 text-center">
            <CheckCheck className="h-8 w-8 text-emerald-500" />
            <p className="mt-3 font-medium text-slate-900">{view === "pending" ? "Nothing is waiting for you" : "No requests match"}</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {view === "pending" ? "New requests from the AI agents and your team appear here, and approvers get a notification." : "Try another filter."}
            </p>
          </Card>
        ) : (
          data.items.map((i) => (
            <Row
              key={i.id}
              item={i}
              selectable={props.can.bulk && bulkable(i)}
              selected={selected.has(i.id)}
              onSelect={(on) =>
                setSelected((prev) => {
                  const n = new Set(prev);
                  if (on) n.add(i.id);
                  else n.delete(i.id);
                  return n;
                })
              }
              onOpen={() => setOpenId(i.id)}
            />
          ))
        )}
      </div>

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">
            Page {page} of {pages}
          </span>
          <Button size="icon" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
            <ChevronLeft />
          </Button>
          <Button size="icon" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
            <ChevronRight />
          </Button>
        </div>
      )}

      <ApprovalSheet approvalId={openId} onClose={closeSheet} onChanged={onChanged} />
    </div>
  );
}

function TypeChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <button
      onClick={onClick}
      className={cn("inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition", active ? "border-primary bg-primary text-white" : "bg-white text-slate-600 hover:border-slate-300")}
    >
      {label}
      {count ? <span className={cn("rounded-full px-1.5", active ? "bg-white/20" : "bg-slate-100")}>{count}</span> : null}
    </button>
  );
}

function Row({ item: i, selectable, selected, onSelect, onOpen }: { item: Item; selectable: boolean; selected: boolean; onSelect: (on: boolean) => void; onOpen: () => void }) {
  const exp = i.status === "PENDING" ? expiresIn(i.expiresAt) : null;
  return (
    <Card className={cn("flex items-start gap-3 p-3 transition hover:border-slate-300 sm:p-4", selected && "border-primary/50 bg-primary/[0.02]")}>
      <div className="flex w-5 shrink-0 justify-center pt-2.5">
        {selectable && <input type="checkbox" className="h-4 w-4 accent-primary" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select ${i.title}`} />}
      </div>
      <TypeIcon type={i.type} />
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{i.typeLabel}</span>
          <RiskBadge risk={i.riskLevel} />
          {i.status !== "PENDING" && <ApprovalStatusBadge status={i.status} />}
          {FINANCIAL_APPROVAL_TYPES.includes(i.type) && <Badge variant="outline">Owner/admin</Badge>}
          {i.edited && <Badge variant="info">Edited</Badge>}
          {i.account?.isMock && <Badge variant="simulated">Simulated</Badge>}
        </div>
        <p className="mt-1 truncate font-medium text-slate-900">{i.title}</p>
        {i.summary && <p className="mt-0.5 line-clamp-2 text-sm text-slate-600">{i.summary}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {i.brand && (
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ background: i.brand.color ?? "#6366f1" }} /> {i.brand.name}
            </span>
          )}
          <AgentLabel agent={i.requestedByAgent} person={i.requestedBy} />
          <span>{ago(i.createdAt)}</span>
          {exp && <span className={cn(exp.urgent && "font-medium text-red-600")}>expires {exp.text}</span>}
          {i.status !== "PENDING" && <span>· {i.execution.label}</span>}
        </p>
      </button>
      <Button size="sm" variant={i.status === "PENDING" && i.canDecide ? "default" : "outline"} onClick={onOpen} className="shrink-0">
        {i.status === "PENDING" && i.canDecide ? "Review" : "View"}
      </Button>
    </Card>
  );
}
