"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  CalendarClock,
  Check,
  ExternalLink,
  Loader2,
  Mail,
  MessagesSquare,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wallet,
} from "lucide-react";
import { CONSENT_STATUSES, LEAD_SOURCE_VALUES, LEAD_STATUS_LABELS, LEAD_STATUS_VALUES, STAGE_VALUES, zonedTimeToUtc } from "@aimh/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle, Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { SimulatedBadge } from "@/components/simulated-badge";
import { apiFetch } from "@/lib/client-api";
import { errorText } from "@/components/content/post-shared";
import { agoLabel, ChannelLabel } from "@/components/inbox/inbox-shared";
import { cn } from "@/lib/utils";
import {
  ACTIVITY_META,
  ActorChip,
  CategoryBadge,
  DUE_TONE,
  DoneIcon,
  LeadStatusBadge,
  PriorityDot,
  ScoreBadge,
  TaskSourceBadge,
  dueLabel,
  money,
  sourceLabel,
  stageLabel,
  toLocalInput,
  type LeadDetail,
  type ProductLite,
  type TeamMember,
} from "./crm-shared";

export interface LeadSheetProps {
  leadId: string | null;
  onClose: () => void;
  onChanged: () => void;
  timeZone: string;
  team: TeamMember[];
  products: ProductLite[];
  can: { write: boolean; manage: boolean };
}

export function LeadSheet({ leadId, onClose, onChanged, timeZone, team, products, can }: LeadSheetProps) {
  const [lead, setLead] = React.useState<LeadDetail | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [lostOpen, setLostOpen] = React.useState(false);

  const load = React.useCallback(async (id: string) => {
    setLoading(true);
    try {
      const r = await apiFetch<{ lead: LeadDetail }>(`/api/v1/leads/${id}`);
      setLead(r.lead);
    } catch (err) {
      toast.error(errorText(err));
      onClose();
    } finally {
      setLoading(false);
    }
  }, [onClose]);

  React.useEffect(() => {
    setEditing(false);
    if (leadId) void load(leadId);
    else setLead(null);
  }, [leadId, load]);

  async function patch(body: Record<string, unknown>, success?: string) {
    if (!lead) return;
    try {
      const r = await apiFetch<{ lead: LeadDetail }>(`/api/v1/leads/${lead.id}`, { method: "PATCH", body });
      setLead(r.lead);
      onChanged();
      if (success) toast.success(success);
      return true;
    } catch (err) {
      toast.error(errorText(err));
      return false;
    }
  }

  function changeStatus(status: string) {
    if (status === "LOST") return setLostOpen(true);
    void patch({ status }, `Marked ${LEAD_STATUS_LABELS[status as keyof typeof LEAD_STATUS_LABELS].toLowerCase()}`);
  }

  async function remove() {
    if (!lead || !confirm(`Delete ${lead.name}? Their timeline, tasks and deals are deleted too.`)) return;
    try {
      await apiFetch(`/api/v1/leads/${lead.id}`, { method: "DELETE" });
      toast.success("Lead deleted");
      onChanged();
      onClose();
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  const open = leadId !== null;
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full bg-slate-50 sm:max-w-xl" closeClassName="text-slate-500 hover:text-slate-900 focus-visible:ring-primary/30" aria-describedby={undefined}>
        <SheetTitle className="sr-only">{lead?.name ?? "Lead"}</SheetTitle>
        {loading && !lead ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : lead ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {/* Header */}
            <div className="border-b bg-white px-5 pb-4 pt-5">
              <div className="flex items-start gap-3 pr-6">
                <ScoreBadge score={lead.score} category={lead.category} size="lg" />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-lg font-semibold text-slate-900">{lead.name}</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <CategoryBadge category={lead.category} />
                    <LeadStatusBadge status={lead.status} />
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <span className="h-2 w-2 rounded-full" style={{ background: lead.brand.primaryColor ?? "#6366f1" }} />
                      {lead.brand.name}
                    </span>
                    {lead.isMock && <SimulatedBadge label="Simulated" />}
                  </div>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="lead-status" className="text-xs text-muted-foreground">
                    Status
                  </Label>
                  <NativeSelect id="lead-status" value={lead.status} disabled={!can.write} onChange={(e) => changeStatus(e.target.value)} className="mt-1 h-9">
                    {LEAD_STATUS_VALUES.map((s) => (
                      <option key={s} value={s}>
                        {LEAD_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div>
                  <Label htmlFor="lead-owner" className="text-xs text-muted-foreground">
                    Assigned to
                  </Label>
                  <NativeSelect
                    id="lead-owner"
                    value={lead.assignedTo?.id ?? ""}
                    disabled={!can.write}
                    onChange={(e) => void patch({ assignedToId: e.target.value || null }, e.target.value ? "Lead assigned" : "Lead unassigned")}
                    className="mt-1 h-9"
                  >
                    <option value="">Unassigned</option>
                    {team.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </div>
              {lead.status === "LOST" && lead.lostReason && <p className="mt-2 text-xs text-muted-foreground">Lost: {lead.lostReason}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {lead.conversation && (
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/inbox?c=${lead.conversation.id}`}>
                      <MessagesSquare className="h-4 w-4" /> Open conversation
                    </Link>
                  </Button>
                )}
                {can.write && (
                  <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)}>
                    <Pencil className="h-4 w-4" /> {editing ? "Close editor" : "Edit details"}
                  </Button>
                )}
                {can.manage && (
                  <Button variant="ghost" size="sm" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={remove}>
                    <Trash2 className="h-4 w-4" /> Delete
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-4 p-5">
              {editing ? (
                <EditLeadForm lead={lead} timeZone={timeZone} onCancel={() => setEditing(false)} onSave={async (body) => (await patch(body, "Lead updated")) && setEditing(false)} />
              ) : (
                <Section title="Details">
                  <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-2">
                    <Field icon={Phone} label="Phone" value={lead.phone} />
                    <Field icon={Mail} label="Email" value={lead.email} />
                    <Field label="Product interest" value={lead.productInterest} />
                    <Field icon={Wallet} label="Budget" value={lead.budget} hint="only if the customer shared it" />
                    <Field label="Timeframe" value={lead.purchaseTimeframe} />
                    <Field label="Source" value={`${sourceLabel(lead.source)}${lead.socialAccount ? ` · ${lead.socialAccount.name}` : ""}`} />
                    <Field icon={ShieldCheck} label="Consent" value={lead.consentStatus.charAt(0) + lead.consentStatus.slice(1).toLowerCase()} />
                    <Field
                      icon={CalendarClock}
                      label="Next follow-up"
                      value={dueLabel(lead.nextFollowUpAt, timeZone).text}
                      className={DUE_TONE[dueLabel(lead.nextFollowUpAt, timeZone).tone]}
                    />
                  </dl>
                  {lead.contactsHidden && <p className="mt-3 text-xs text-muted-foreground">Contact details are partly hidden for your role.</p>}
                  {lead.notes && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{lead.notes}</p>}
                  {lead.conversation && (
                    <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                      From <ChannelLabel channel={lead.conversation.channel} /> · last message {agoLabel(lead.conversation.lastMessageAt)}
                    </p>
                  )}
                </Section>
              )}

              <ScoreSection lead={lead} canWrite={can.write} onRescored={(l) => (setLead(l), onChanged())} />
              <TasksSection lead={lead} team={team} timeZone={timeZone} canWrite={can.write} onChanged={() => (void load(lead.id), onChanged())} />
              <DealsSection lead={lead} products={products} canWrite={can.write} onChanged={() => (void load(lead.id), onChanged())} />
              <TimelineSection lead={lead} timeZone={timeZone} canWrite={can.write} onNote={(l) => setLead(l)} />
            </div>
          </div>
        ) : null}
        <LostReasonDialog
          open={lostOpen}
          onOpenChange={setLostOpen}
          onConfirm={async (reason) => {
            if (await patch({ status: "LOST", lostReason: reason }, "Marked lost")) setLostOpen(false);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Field({ label, value, icon: Icon, hint, className }: { label: string; value: string | null; icon?: React.ElementType; hint?: string; className?: string }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-xs text-muted-foreground">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </dt>
      <dd className={cn("truncate font-medium text-slate-800", !value && "font-normal text-slate-400", className)} title={hint && !value ? `Empty — ${hint}` : (value ?? undefined)}>
        {value || "—"}
      </dd>
    </div>
  );
}

function ScoreSection({ lead, canWrite, onRescored }: { lead: LeadDetail; canWrite: boolean; onRescored: (l: LeadDetail) => void }) {
  const [busy, setBusy] = React.useState(false);
  async function rescore() {
    setBusy(true);
    try {
      const r = await apiFetch<{ lead: LeadDetail }>(`/api/v1/leads/${lead.id}/rescore`, { method: "POST" });
      onRescored(r.lead);
      toast.success(`Score updated: ${r.lead.score}`);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const items = lead.scoreBreakdown;
  return (
    <Section
      title="Why this score"
      action={
        canWrite && (
          <Button variant="ghost" size="sm" onClick={rescore} disabled={busy} className="h-7 text-xs">
            <RefreshCw className={cn("h-3.5 w-3.5", busy && "animate-spin")} /> Rescore
          </Button>
        )
      }
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No buying signals yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((i, idx) => (
            <li key={idx} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-slate-700">{i.label}</span>
              <span className={cn("shrink-0 font-medium tabular-nums", i.points > 0 ? "text-emerald-700" : i.points < 0 ? "text-red-600" : "text-slate-500")}>
                {i.points > 0 ? `+${i.points}` : i.points}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Scored from what the customer said and did; 70+ is hot, 40+ warm. Updated {lead.scoredAt ? agoLabel(lead.scoredAt) : "never"}.
      </p>
    </Section>
  );
}

function TasksSection({ lead, team, timeZone, canWrite, onChanged }: { lead: LeadDetail; team: TeamMember[]; timeZone: string; canWrite: boolean; onChanged: () => void }) {
  const [adding, setAdding] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [due, setDue] = React.useState(() => toLocalInput(new Date(Date.now() + 86400_000).toISOString(), timeZone));
  const [assignee, setAssignee] = React.useState(lead.assignedTo?.id ?? "");
  const [busy, setBusy] = React.useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/v1/tasks", { method: "POST", body: { leadId: lead.id, title, dueAt: zonedTimeToUtc(due, timeZone).toISOString(), ...(assignee ? { assignedToId: assignee } : {}) } });
      toast.success("Task added");
      setTitle("");
      setAdding(false);
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(id: string, status: "DONE" | "OPEN") {
    try {
      await apiFetch(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status } });
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  return (
    <Section
      title="Follow-ups"
      action={
        canWrite && !adding && (
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Add task
          </Button>
        )
      }
    >
      {adding && (
        <form onSubmit={add} className="mb-3 space-y-2 rounded-lg border bg-slate-50 p-3">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Call to confirm the order" required maxLength={200} aria-label="Task title" />
          <div className="grid grid-cols-2 gap-2">
            <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} required aria-label="Due" />
            <NativeSelect value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assign to">
              <option value="">Me</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || !title.trim()}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Add
            </Button>
          </div>
        </form>
      )}
      {lead.tasks.length === 0 ? (
        !adding && <p className="text-sm text-muted-foreground">No follow-ups planned.</p>
      ) : (
        <ul className="divide-y">
          {lead.tasks.map((t) => {
            const due = dueLabel(t.dueAt, timeZone);
            const done = t.status !== "OPEN";
            return (
              <li key={t.id} className="flex items-start gap-3 py-2.5">
                <button
                  type="button"
                  disabled={!canWrite || t.status === "CANCELLED"}
                  onClick={() => setStatus(t.id, done ? "OPEN" : "DONE")}
                  className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition", done ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 hover:border-primary")}
                  aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
                >
                  {done && <Check className="h-3 w-3" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm text-slate-800", done && "text-muted-foreground line-through")}>{t.title}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <PriorityDot priority={t.priority} />
                    {t.status === "CANCELLED" ? <span>Cancelled</span> : <span className={done ? "" : DUE_TONE[due.tone]}>{done ? "Done" : due.text}</span>}
                    {t.assignedTo && <span>· {t.assignedTo.name}</span>}
                    <TaskSourceBadge source={t.source} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function DealsSection({ lead, products, canWrite, onChanged }: { lead: LeadDetail; products: ProductLite[]; canWrite: boolean; onChanged: () => void }) {
  const [open, setOpen] = React.useState(false);
  const brandProducts = products.filter((p) => p.brandId === lead.brand.id);
  return (
    <Section
      title="Deals"
      action={
        canWrite && !["WON", "LOST"].includes(lead.status) && (
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New deal
          </Button>
        )
      }
    >
      {lead.opportunities.length === 0 ? (
        <p className="text-sm text-muted-foreground">No deals yet. Create one when the customer is ready to buy.</p>
      ) : (
        <ul className="space-y-2">
          {lead.opportunities.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-800">{o.title}</p>
                <p className="text-xs text-muted-foreground">
                  {stageLabel(o.stage)} · {o.probability}% {o.checkoutUrl && "· "}
                  {o.checkoutUrl && (
                    <a href={o.checkoutUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                      checkout link <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </p>
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{money(o.value, o.currency)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Manage deal stages on the{" "}
        <Link href="/pipeline" className="text-primary hover:underline">
          Sales Pipeline
        </Link>
        .
      </p>
      <NewDealDialog open={open} onOpenChange={setOpen} leadId={lead.id} products={brandProducts} onCreated={onChanged} />
    </Section>
  );
}

export function NewDealDialog({
  open,
  onOpenChange,
  leadId,
  products,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  leadId: string;
  products: ProductLite[];
  onCreated: () => void;
}) {
  const [productId, setProductId] = React.useState("");
  const [qty, setQty] = React.useState("1");
  const [value, setValue] = React.useState("");
  const [stage, setStage] = React.useState<string>("DISCOVERY");
  const [busy, setBusy] = React.useState(false);
  const product = products.find((p) => p.id === productId);
  const computed = product ? product.price * (Number(qty) || 1) : null;

  React.useEffect(() => {
    if (open) {
      setProductId(products[0]?.id ?? "");
      setQty("1");
      setValue("");
      setStage("DISCOVERY");
    }
  }, [open, products]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/v1/opportunities", {
        method: "POST",
        body: { leadId, productId: productId || null, quantity: Number(qty) || 1, stage, ...(value ? { value: Number(value) } : {}) },
      });
      toast.success("Deal created");
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogTitle>New deal</DialogTitle>
        <DialogDescription>The value comes from the live catalogue price unless you enter one. The AI never sets prices or discounts.</DialogDescription>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <Label htmlFor="deal-product">Product</Label>
            <NativeSelect id="deal-product" value={productId} onChange={(e) => setProductId(e.target.value)} className="mt-1">
              <option value="">No product (enter a value)</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {money(p.price, p.currency)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="deal-qty">Quantity</Label>
              <Input id="deal-qty" type="number" min={1} max={10000} value={qty} onChange={(e) => setQty(e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="deal-stage">Stage</Label>
              <NativeSelect id="deal-stage" value={stage} onChange={(e) => setStage(e.target.value)} className="mt-1">
                {STAGE_VALUES.filter((s) => s !== "LOST").map((s) => (
                  <option key={s} value={s}>
                    {stageLabel(s)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div>
            <Label htmlFor="deal-value">Value {product ? "(optional)" : ""}</Label>
            <Input
              id="deal-value"
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={computed !== null ? `${computed.toLocaleString("en-US")} from the catalogue` : "e.g. 4500"}
              required={!product}
              className="mt-1"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Create deal
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TimelineSection({ lead, timeZone, canWrite, onNote }: { lead: LeadDetail; timeZone: string; canWrite: boolean; onNote: (l: LeadDetail) => void }) {
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await apiFetch<{ lead: LeadDetail }>(`/api/v1/leads/${lead.id}/notes`, { method: "POST", body: { text: note } });
      setNote("");
      onNote(r.lead);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <Section title="Timeline">
      {canWrite && (
        <form onSubmit={addNote} className="mb-4 flex gap-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note…" maxLength={2000} aria-label="Note" />
          <Button type="submit" variant="outline" disabled={busy || !note.trim()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add"}
          </Button>
        </form>
      )}
      <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[13px] before:top-2 before:w-px before:bg-slate-200">
        {lead.activities.map((a) => {
          const m = ACTIVITY_META[a.type] ?? ACTIVITY_META.NOTE!;
          const Icon = m.icon;
          return (
            <li key={a.id} className="relative flex gap-3">
              <span className={cn("relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ring-4 ring-white", m.className)}>
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className={cn("text-sm text-slate-800", a.type === "NOTE" && "whitespace-pre-wrap rounded-lg bg-yellow-50/60 px-2.5 py-1.5")}>{a.summary}</p>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <ActorChip actorType={a.actorType} actorName={a.actorName} />
                  <span>{fmt.format(new Date(a.createdAt))}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

function EditLeadForm({ lead, timeZone, onCancel, onSave }: { lead: LeadDetail; timeZone: string; onCancel: () => void; onSave: (body: Record<string, unknown>) => Promise<unknown> }) {
  const [f, setF] = React.useState({
    name: lead.name,
    phone: lead.phone ?? "",
    email: lead.email ?? "",
    productInterest: lead.productInterest ?? "",
    budget: lead.budget ?? "",
    purchaseTimeframe: lead.purchaseTimeframe ?? "",
    source: lead.source,
    consentStatus: lead.consentStatus,
    nextFollowUpAt: toLocalInput(lead.nextFollowUpAt, timeZone),
    notes: lead.notes ?? "",
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((v) => ({ ...v, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const body: Record<string, unknown> = {
      name: f.name,
      productInterest: f.productInterest,
      budget: f.budget,
      purchaseTimeframe: f.purchaseTimeframe,
      source: f.source,
      consentStatus: f.consentStatus,
      notes: f.notes,
      nextFollowUpAt: f.nextFollowUpAt ? zonedTimeToUtc(f.nextFollowUpAt, timeZone).toISOString() : null,
    };
    // Masked values (viewer-style) are never sent back.
    if (!lead.contactsHidden) {
      body.phone = f.phone;
      body.email = f.email;
    }
    await onSave(body);
    setBusy(false);
  }

  return (
    <Section title="Edit details">
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="e-name">Name</Label>
          <Input id="e-name" value={f.name} onChange={set("name")} required maxLength={120} className="mt-1" />
        </div>
        <div>
          <Label htmlFor="e-phone">Phone</Label>
          <Input id="e-phone" value={f.phone} onChange={set("phone")} disabled={lead.contactsHidden} inputMode="tel" maxLength={30} className="mt-1" />
        </div>
        <div>
          <Label htmlFor="e-email">Email</Label>
          <Input id="e-email" type="email" value={f.email} onChange={set("email")} disabled={lead.contactsHidden} maxLength={200} className="mt-1" />
        </div>
        <div>
          <Label htmlFor="e-interest">Product interest</Label>
          <Input id="e-interest" value={f.productInterest} onChange={set("productInterest")} maxLength={200} className="mt-1" />
        </div>
        <div>
          <Label htmlFor="e-budget">Budget</Label>
          <Input id="e-budget" value={f.budget} onChange={set("budget")} maxLength={100} placeholder="Only if the customer shared it" className="mt-1" />
        </div>
        <div>
          <Label htmlFor="e-time">Purchase timeframe</Label>
          <Input id="e-time" value={f.purchaseTimeframe} onChange={set("purchaseTimeframe")} maxLength={100} className="mt-1" />
        </div>
        <div>
          <Label htmlFor="e-follow">Next follow-up</Label>
          <Input id="e-follow" type="datetime-local" value={f.nextFollowUpAt} onChange={set("nextFollowUpAt")} className="mt-1" />
        </div>
        <div>
          <Label htmlFor="e-source">Source</Label>
          <NativeSelect id="e-source" value={f.source} onChange={set("source")} className="mt-1">
            {LEAD_SOURCE_VALUES.map((s) => (
              <option key={s} value={s}>
                {sourceLabel(s)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label htmlFor="e-consent">Consent</Label>
          <NativeSelect id="e-consent" value={f.consentStatus} onChange={set("consentStatus")} className="mt-1">
            {CONSENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="e-notes">Notes</Label>
          <Textarea id="e-notes" value={f.notes} onChange={set("notes")} maxLength={4000} rows={3} className="mt-1" />
        </div>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
          </Button>
        </div>
      </form>
    </Section>
  );
}

export function LostReasonDialog({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) setReason("");
  }, [open]);
  const presets = ["Price too high", "Chose another brand", "No response", "Out of stock", "Not ready to buy"];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogTitle>Why was it lost?</DialogTitle>
        <DialogDescription>A short reason helps the team see patterns. Open follow-ups are cancelled.</DialogDescription>
        <div className="mt-4 flex flex-wrap gap-2">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setReason(p)}
              className={cn("rounded-full border px-3 py-1 text-xs transition", reason === p ? "border-primary bg-primary/10 text-primary" : "hover:bg-slate-50")}
            >
              {p}
            </button>
          ))}
        </div>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or write a reason" maxLength={300} className="mt-3" aria-label="Reason" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy || !reason.trim()}
            onClick={async () => {
              setBusy(true);
              await onConfirm(reason.trim());
              setBusy(false);
            }}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Mark lost
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { DoneIcon };
