"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CalendarDays, CircleDollarSign, ExternalLink, Loader2, Percent, Plus, Search, Target, Trash2, Trophy } from "lucide-react";
import { STAGE_VALUES, zonedTimeToUtc } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { SimulatedBadge } from "@/components/simulated-badge";
import { errorText } from "@/components/content/post-shared";
import { CategoryBadge, STAGE_STYLE, money, stageLabel, toLocalInput, type OpportunityDto, type ProductLite, type TeamMember } from "@/components/crm/crm-shared";
import { LostReasonDialog, NewDealDialog } from "@/components/crm/lead-sheet";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

type Deal = OpportunityDto & {
  lead: { id: string; name: string; category: string; score: number; isMock: boolean };
  brand: { id: string; name: string; primaryColor: string | null };
};
interface Pipeline {
  opportunities: Deal[];
  summary: {
    openCount: number;
    openValue: number;
    weightedValue: number;
    wonThisMonthValue: number;
    wonThisMonthCount: number;
    winRate: number | null;
    currency: string;
  };
}

export function PipelineClient(props: {
  initial: Pipeline;
  brandId: string | null;
  timeZone: string;
  team: TeamMember[];
  products: ProductLite[];
  can: { write: boolean; manage: boolean };
}) {
  const { brandId, timeZone, team, can } = props;
  const [data, setData] = React.useState(props.initial);
  const [owner, setOwner] = React.useState("");
  const [q, setQ] = React.useState("");
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [overStage, setOverStage] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<Deal | null>(null);
  const [lostFor, setLostFor] = React.useState<Deal | null>(null);
  const [newOpen, setNewOpen] = React.useState(false);
  const first = React.useRef(true);

  const load = React.useCallback(async () => {
    const p = new URLSearchParams();
    if (brandId) p.set("brandId", brandId);
    if (owner) p.set("ownerId", owner);
    if (q) p.set("q", q);
    try {
      setData(await apiFetch<Pipeline>(`/api/v1/opportunities?${p}`));
    } catch (err) {
      toast.error(errorText(err));
    }
  }, [brandId, owner, q]);

  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void load(), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  async function move(deal: Deal, stage: string, lostReason?: string) {
    if (deal.stage === stage) return;
    if (stage === "LOST" && !lostReason) return setLostFor(deal);
    // Optimistic: move the card now, roll back if the server refuses.
    const before = data;
    setData((d) => ({ ...d, opportunities: d.opportunities.map((o) => (o.id === deal.id ? { ...o, stage: stage as Deal["stage"] } : o)) }));
    try {
      await apiFetch(`/api/v1/opportunities/${deal.id}`, { method: "PATCH", body: { stage, ...(lostReason ? { lostReason } : {}) } });
      toast.success(`${deal.title} → ${stageLabel(stage)}`);
      void load();
    } catch (err) {
      setData(before);
      toast.error(errorText(err));
    }
  }

  const s = data.summary;
  const anyMock = data.opportunities.some((o) => o.lead.isMock);

  return (
    <div>
      <PageHeader
        eyebrow={anyMock ? <SimulatedBadge label="Includes simulated deals" /> : undefined}
        title="Sales Pipeline"
        description="Deals move from discovery to won. Drag a card to change its stage; winning or losing a deal updates the lead."
        actions={
          can.write && (
            <Button onClick={() => setNewOpen(true)}>
              <Plus className="h-4 w-4" /> New deal
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Open pipeline" value={money(s.openValue, s.currency, true)} icon={CircleDollarSign} tone="indigo" hint={`${s.openCount} open deal${s.openCount === 1 ? "" : "s"}`} />
        <KpiCard label="Weighted forecast" value={money(s.weightedValue, s.currency, true)} icon={Target} tone="violet" hint="Value × win probability" />
        <KpiCard label="Won this month" value={money(s.wonThisMonthValue, s.currency, true)} icon={Trophy} tone="emerald" hint={`${s.wonThisMonthCount} deal${s.wonThisMonthCount === 1 ? "" : "s"}`} />
        <KpiCard label="Win rate (90 days)" value={s.winRate === null ? "—" : `${s.winRate}%`} icon={Percent} tone="amber" hint="Won ÷ closed deals" />
      </div>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search deals or leads" className="pl-9" aria-label="Search deals" />
        </div>
        <NativeSelect aria-label="Owner" value={owner} onChange={(e) => setOwner(e.target.value)} wrapperClassName="sm:w-52">
          <option value="">All owners</option>
          <option value="me">My deals</option>
          {team.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="grid min-w-[1100px] grid-cols-5 gap-3">
          {STAGE_VALUES.map((stage) => {
            const deals = data.opportunities.filter((o) => o.stage === stage);
            const total = deals.reduce((sum, d) => sum + d.value, 0);
            const style = STAGE_STYLE[stage]!;
            return (
              <section
                key={stage}
                aria-label={`${stageLabel(stage)} stage`}
                onDragOver={(e) => {
                  if (!can.write || !dragId) return;
                  e.preventDefault();
                  setOverStage(stage);
                }}
                onDragLeave={() => setOverStage((s2) => (s2 === stage ? null : s2))}
                onDrop={(e) => {
                  e.preventDefault();
                  // The id travels with the drag itself, so the dropped card is always the dragged one.
                  const draggedId = e.dataTransfer.getData("text/plain") || dragId;
                  const deal = data.opportunities.find((o) => o.id === draggedId);
                  setDragId(null);
                  setOverStage(null);
                  if (deal) void move(deal, stage);
                }}
                className={cn("flex min-h-[420px] flex-col rounded-xl border bg-slate-50/70 transition", overStage === stage && "border-primary/50 bg-primary/5 ring-2 ring-primary/20")}
              >
                <header className="border-b bg-white/60 px-3 py-2.5">
                  <div className={cn("mb-2 h-1 rounded-full", style.bar)} />
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-800">{stageLabel(stage)}</h2>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-slate-200">{deals.length}</span>
                  </div>
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{money(total, s.currency, true)}</p>
                </header>
                <div className="flex flex-1 flex-col gap-2 p-2">
                  {deals.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted-foreground">{can.write ? "Drop deals here" : "No deals"}</p>}
                  {deals.map((d) => (
                    <article
                      key={d.id}
                      draggable={can.write}
                      onDragStart={(e) => {
                        setDragId(d.id);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", d.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOverStage(null);
                      }}
                      className={cn("group rounded-lg border bg-white p-3 shadow-sm transition hover:border-primary/40 hover:shadow", can.write && "cursor-grab active:cursor-grabbing", dragId === d.id && "opacity-50")}
                    >
                      <button type="button" onClick={() => setEditing(d)} className="block w-full text-left">
                        <p className="line-clamp-2 text-sm font-medium text-slate-900">{d.title}</p>
                        <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: d.brand.primaryColor ?? "#6366f1" }} />
                          {d.lead.name}
                        </p>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold tabular-nums text-slate-900">{money(d.value, d.currency)}</span>
                          <span className="text-[11px] tabular-nums text-muted-foreground">{d.probability}%</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <CategoryBadge category={d.lead.category} />
                          {d.expectedCloseDate && !["WON", "LOST"].includes(d.stage) && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                              <CalendarDays className="h-3 w-3" />
                              {new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(new Date(d.expectedCloseDate))}
                            </span>
                          )}
                        </div>
                      </button>
                      {/* Keyboard / touch alternative to drag-and-drop */}
                      {can.write && (
                        <NativeSelect
                          aria-label={`Move ${d.title} to stage`}
                          value={d.stage}
                          onChange={(e) => void move(d, e.target.value)}
                          className="mt-2 h-7 text-xs"
                          wrapperClassName="lg:hidden lg:group-focus-within:block"
                        >
                          {STAGE_VALUES.map((st) => (
                            <option key={st} value={st}>
                              Move to {stageLabel(st)}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Won and lost deals are shown for 90 days. Deal values come from the live catalogue or a person; the AI never sets prices or discounts.</p>

      <EditDealDialog
        deal={editing}
        team={team}
        timeZone={timeZone}
        canWrite={can.write}
        onClose={() => setEditing(null)}
        onMove={(d, st) => {
          setEditing(null);
          void move(d, st);
        }}
        onSaved={() => {
          setEditing(null);
          void load();
        }}
      />
      <LostReasonDialog
        open={lostFor !== null}
        onOpenChange={(o) => !o && setLostFor(null)}
        onConfirm={async (reason) => {
          const d = lostFor!;
          setLostFor(null);
          await move(d, "LOST", reason);
        }}
      />
      <PickLeadForDeal open={newOpen} onOpenChange={setNewOpen} brandId={brandId} products={props.products} onCreated={() => void load()} />
    </div>
  );
}

function EditDealDialog({
  deal,
  team,
  timeZone,
  canWrite,
  onClose,
  onMove,
  onSaved,
}: {
  deal: Deal | null;
  team: TeamMember[];
  timeZone: string;
  canWrite: boolean;
  onClose: () => void;
  onMove: (d: Deal, stage: string) => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({ title: "", value: "", probability: "", expectedCloseDate: "", ownerId: "", checkoutUrl: "" });
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (deal)
      setF({
        title: deal.title,
        value: String(deal.value),
        probability: String(deal.probability),
        expectedCloseDate: deal.expectedCloseDate ? toLocalInput(deal.expectedCloseDate, timeZone).slice(0, 10) : "",
        ownerId: deal.owner?.id ?? "",
        checkoutUrl: deal.checkoutUrl ?? "",
      });
  }, [deal, timeZone]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((v) => ({ ...v, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!deal) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/opportunities/${deal.id}`, {
        method: "PATCH",
        body: {
          title: f.title,
          value: Number(f.value),
          probability: Number(f.probability),
          expectedCloseDate: f.expectedCloseDate ? zonedTimeToUtc(`${f.expectedCloseDate}T12:00`, timeZone).toISOString() : null,
          ownerId: f.ownerId || null,
          checkoutUrl: f.checkoutUrl,
        },
      });
      toast.success("Deal updated");
      onSaved();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deal || !confirm(`Delete the deal "${deal.title}"?`)) return;
    try {
      await apiFetch(`/api/v1/opportunities/${deal.id}`, { method: "DELETE" });
      toast.success("Deal deleted");
      onSaved();
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  return (
    <Dialog open={deal !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        {deal && (
          <>
            <DialogTitle>{deal.title}</DialogTitle>
            <DialogDescription>
              {deal.brand.name} ·{" "}
              <Link href={`/leads?lead=${deal.lead.id}`} className="text-primary hover:underline">
                {deal.lead.name}
              </Link>{" "}
              · {stageLabel(deal.stage)}
            </DialogDescription>
            {canWrite && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {STAGE_VALUES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => onMove(deal, st)}
                    disabled={st === deal.stage}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition",
                      st === deal.stage ? "border-primary bg-primary text-white" : st === "WON" ? "hover:border-emerald-300 hover:bg-emerald-50" : st === "LOST" ? "hover:border-red-200 hover:bg-red-50" : "hover:bg-slate-50",
                    )}
                  >
                    {stageLabel(st)}
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={save} className="mt-4 grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <Label htmlFor="d-title">Title</Label>
                <Input id="d-title" value={f.title} onChange={set("title")} disabled={!canWrite} required maxLength={200} className="mt-1" />
              </div>
              <div>
                <Label htmlFor="d-value">Value ({deal.currency})</Label>
                <Input id="d-value" type="number" min={0} step="any" value={f.value} onChange={set("value")} disabled={!canWrite} required className="mt-1" />
              </div>
              <div>
                <Label htmlFor="d-prob">Win probability (%)</Label>
                <Input id="d-prob" type="number" min={0} max={100} value={f.probability} onChange={set("probability")} disabled={!canWrite} className="mt-1" />
              </div>
              <div>
                <Label htmlFor="d-close">Expected close</Label>
                <Input id="d-close" type="date" value={f.expectedCloseDate} onChange={set("expectedCloseDate")} disabled={!canWrite} className="mt-1" />
              </div>
              <div>
                <Label htmlFor="d-owner">Owner</Label>
                <NativeSelect id="d-owner" value={f.ownerId} onChange={set("ownerId")} disabled={!canWrite} className="mt-1">
                  <option value="">Nobody</option>
                  {team.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="col-span-2">
                <Label htmlFor="d-link">Official checkout link</Label>
                <div className="mt-1 flex gap-2">
                  <Input id="d-link" value={f.checkoutUrl} onChange={set("checkoutUrl")} disabled={!canWrite} placeholder="https://" maxLength={500} />
                  {deal.checkoutUrl && (
                    <Button variant="outline" size="icon" asChild>
                      <a href={deal.checkoutUrl} target="_blank" rel="noopener noreferrer" aria-label="Open checkout link">
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    </Button>
                  )}
                </div>
              </div>
              {canWrite && (
                <div className="col-span-2 flex items-center justify-between gap-2 pt-1">
                  <Button type="button" variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={remove}>
                    <Trash2 className="h-4 w-4" /> Delete
                  </Button>
                  <div className="flex gap-2">
                    <Button type="button" variant="ghost" onClick={onClose}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={busy}>
                      {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
                    </Button>
                  </div>
                </div>
              )}
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Pick an open lead first, then reuse the lead sheet's deal form. */
function PickLeadForDeal({
  open,
  onOpenChange,
  brandId,
  products,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  brandId: string | null;
  products: ProductLite[];
  onCreated: () => void;
}) {
  const [q, setQ] = React.useState("");
  const [leads, setLeads] = React.useState<{ id: string; name: string; productInterest: string | null; category: string; brand: { id: string; name: string } }[]>([]);
  const [picked, setPicked] = React.useState<{ id: string; brandId: string } | null>(null);
  React.useEffect(() => {
    if (!open) {
      setPicked(null);
      setQ("");
      return;
    }
    const t = setTimeout(async () => {
      const p = new URLSearchParams({ scope: "open", sort: "score", limit: "20" });
      if (q) p.set("q", q);
      if (brandId) p.set("brandId", brandId);
      try {
        const r = await apiFetch<{ leads: typeof leads }>(`/api/v1/leads?${p}`);
        setLeads(r.leads);
      } catch (err) {
        toast.error(errorText(err));
      }
    }, 250);
    return () => clearTimeout(t);
  }, [open, q, brandId]);

  if (picked) {
    return (
      <NewDealDialog
        open={open}
        onOpenChange={onOpenChange}
        leadId={picked.id}
        products={products.filter((p) => p.brandId === picked.brandId)}
        onCreated={onCreated}
      />
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogTitle>New deal</DialogTitle>
        <DialogDescription>Which lead is this deal for?</DialogDescription>
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search open leads" className="pl-9" autoFocus aria-label="Search open leads" />
        </div>
        <ul className="mt-3 max-h-72 divide-y overflow-y-auto rounded-lg border">
          {leads.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">No open leads found</li>}
          {leads.map((l) => (
            <li key={l.id}>
              <button type="button" onClick={() => setPicked({ id: l.id, brandId: l.brand.id })} className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-slate-50">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-900">{l.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {l.productInterest ?? "No product yet"} · {l.brand.name}
                  </span>
                </span>
                <CategoryBadge category={l.category} />
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
