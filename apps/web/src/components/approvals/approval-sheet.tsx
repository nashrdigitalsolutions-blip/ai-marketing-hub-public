"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, Bot, Check, Clock, ExternalLink, Loader2, Lock, Pencil, ShieldCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { SimulatedBadge } from "@/components/simulated-badge";
import { PlatformIcon } from "@/components/platform-icon";
import { errorText } from "@/components/content/post-shared";
import type { ApprovalDetail } from "@/lib/services/approvals";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import { AgentLabel, ago, ApprovalStatusBadge, expiresIn, money, RiskBadge, TypeIcon } from "./approval-shared";

type Preview = ApprovalDetail["preview"];

/** Review one request: preview what will happen, read the AI's reasoning, edit, then approve or reject. */
export function ApprovalSheet({ approvalId, onClose, onChanged }: { approvalId: string | null; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = React.useState<ApprovalDetail | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<"approve" | "reject" | "save" | null>(null);

  const load = React.useCallback(async () => {
    if (!approvalId) return;
    setLoading(true);
    try {
      const r = await apiFetch<{ approval: ApprovalDetail }>(`/api/v1/approvals/${approvalId}`);
      setData(r.approval);
    } catch (err) {
      toast.error(errorText(err));
      onClose();
    } finally {
      setLoading(false);
    }
  }, [approvalId, onClose]);

  React.useEffect(() => {
    setData(null);
    setEditing(false);
    setNote("");
    void load();
  }, [load]);

  const editable = editableValue(data?.preview, data);
  function startEdit() {
    setDraft(editable?.value ?? "");
    setEditing(true);
  }

  function editBody(): Record<string, unknown> | undefined {
    if (!editing || !editable || !data) return undefined;
    const v = draft.trim();
    if (v === (editable.value ?? "").trim()) return undefined;
    return { [editable.field]: editable.field === "proposedDailyBudget" ? Number(v) : v };
  }

  async function save() {
    const edit = editBody();
    if (!edit || !data) return setEditing(false);
    setBusy("save");
    try {
      await apiFetch(`/api/v1/approvals/${data.id}`, { method: "PATCH", body: edit });
      toast.success("Change saved. It still needs a decision.");
      setEditing(false);
      await load();
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function decide(decision: "approve" | "reject") {
    if (!data) return;
    setBusy(decision);
    try {
      const edit = decision === "approve" ? editBody() : undefined;
      const r = await apiFetch<{ message: string; approval: ApprovalDetail }>(`/api/v1/approvals/${data.id}/decide`, {
        method: "POST",
        body: { decision, note: note.trim() || undefined, ...(edit ? { edit } : {}) },
      });
      toast.success(r.message);
      setData(r.approval);
      setEditing(false);
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
      void load();
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  const exp = data?.status === "PENDING" ? expiresIn(data.expiresAt) : null;

  return (
    <Sheet open={!!approvalId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto bg-slate-50 sm:max-w-xl" closeClassName="text-slate-500 hover:text-slate-900 focus-visible:ring-primary/30" aria-describedby={undefined}>
        <SheetTitle className="sr-only">{data?.title ?? "Approval"}</SheetTitle>
        {loading && !data ? (
          <div className="space-y-4 p-6">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        ) : data ? (
          <div className="space-y-4 p-5 sm:p-6">
            <div className="flex items-start gap-3 pr-8">
              <TypeIcon type={data.type} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{data.typeLabel}</Badge>
                  <RiskBadge risk={data.riskLevel} />
                  <ApprovalStatusBadge status={data.status} />
                  {data.edited && <Badge variant="info">Edited</Badge>}
                </div>
                <h2 className="mt-1.5 text-base font-semibold leading-snug text-slate-900">{data.title}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  <AgentLabel agent={data.requestedByAgent} person={data.requestedBy} /> · {ago(data.createdAt)}
                  {exp && <span className={cn("ml-1", exp.urgent && "font-medium text-red-600")}>· expires {exp.text}</span>}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-2 text-xs">
              <Meta label="Brand">
                {data.brand ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: data.brand.color ?? "#6366f1" }} /> {data.brand.name}
                  </span>
                ) : (
                  "Workspace"
                )}
              </Meta>
              <Meta label="Account">
                {data.account ? (
                  <span className="inline-flex items-center gap-1.5">
                    <PlatformIcon platform={data.account.platform} className="h-3.5 w-3.5" /> {data.account.name}
                    {data.account.isMock && <span className="text-amber-700">(simulated)</span>}
                  </span>
                ) : (
                  "—"
                )}
              </Meta>
              <Meta label="Execution" className="col-span-2">
                <span className={cn(data.execution.state === "failed" && "text-red-600", data.execution.state === "done" && "text-emerald-700")}>{data.execution.label}</span>
              </Meta>
              {data.decidedBy && (
                <Meta label="Decided by" className="col-span-2">
                  {data.decidedBy}
                  {data.decidedAt ? ` · ${new Date(data.decidedAt).toLocaleString()}` : ""}
                  {data.decisionNote ? ` — “${data.decisionNote}”` : ""}
                </Meta>
              )}
            </dl>

            <section className="rounded-xl border bg-white p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Preview</h3>
                <div className="flex items-center gap-2">
                  {"href" in data.preview && data.preview.href && (
                    <Link href={data.preview.href} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                      Open <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                  {data.canEdit && editable && !editing && (
                    <Button size="sm" variant="outline" onClick={startEdit}>
                      <Pencil /> Edit
                    </Button>
                  )}
                </div>
              </div>
              <PreviewBody preview={data.preview} summary={data.summary} editing={editing} draft={draft} setDraft={setDraft} editable={editable} />
              {editing && (
                <div className="mt-3 flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={busy !== null}>
                    Cancel
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void save()} disabled={busy !== null}>
                    {busy === "save" ? <Loader2 className="animate-spin" /> : null} Save edit
                  </Button>
                </div>
              )}
            </section>

            {data.aiReasoning && (
              <section className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-indigo-900">
                  <Bot className="h-4 w-4" /> AI reasoning
                </h3>
                <p className="mt-1.5 whitespace-pre-line text-sm text-indigo-950/80">{data.aiReasoning}</p>
              </section>
            )}

            {data.executionError && (
              <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {data.executionError}
              </div>
            )}

            {data.status === "PENDING" && (
              <section className="rounded-xl border bg-white p-4">
                {data.canDecide ? (
                  <>
                    {data.financial && (
                      <p className="mb-3 flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
                        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        Financial request. Approving runs it right away; budget limits are checked again first.
                      </p>
                    )}
                    <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the team (optional)" maxLength={500} className="min-h-[64px] bg-white" />
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <Button variant="outline" onClick={() => void decide("reject")} disabled={busy !== null}>
                        {busy === "reject" ? <Loader2 className="animate-spin" /> : <X />} Reject
                      </Button>
                      <Button onClick={() => void decide("approve")} disabled={busy !== null}>
                        {busy === "approve" ? <Loader2 className="animate-spin" /> : <Check />} {editing ? "Save & approve" : "Approve"}
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Lock className="h-4 w-4" /> {data.decideBlockedReason}
                  </p>
                )}
              </section>
            )}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Meta({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-lg border bg-white px-3 py-2", className)}>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-slate-800">{children}</dd>
    </div>
  );
}

interface Editable {
  field: "caption" | "reply" | "proposedDailyBudget" | "summary";
  value: string;
  label: string;
}

function editableValue(p: Preview | undefined, d: ApprovalDetail | null): Editable | null {
  if (!p || !d) return null;
  if (p.kind === "post") return { field: "caption", value: p.post.caption, label: "Caption" };
  if (p.kind === "reply") return p.reply.status === "PENDING_APPROVAL" ? { field: "reply", value: p.reply.text, label: "Reply" } : null;
  if (p.kind === "campaign") return p.change.action === "INCREASE_BUDGET" ? { field: "proposedDailyBudget", value: String(p.change.proposedDailyBudget ?? ""), label: "Proposed daily budget" } : null;
  if (p.kind === "generic") return { field: "summary", value: d.summary ?? "", label: "What will be offered or done" };
  return null;
}

function PreviewBody({ preview: p, summary, editing, draft, setDraft, editable }: { preview: Preview; summary: string | null; editing: boolean; draft: string; setDraft: (v: string) => void; editable: Editable | null }) {
  const editor =
    editing && editable ? (
      editable.field === "proposedDailyBudget" ? (
        <Input type="number" min={1} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={editable.label} className="max-w-[200px]" />
      ) : (
        <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={editable.label} className="min-h-[120px]" maxLength={editable.field === "caption" ? 2200 : 1000} />
      )
    ) : null;

  if (p.kind === "missing") return <p className="text-sm text-muted-foreground">{p.message}</p>;

  if (p.kind === "post") {
    const post = p.post;
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium text-slate-900">{post.title}</p>
        {post.mediaUrls.length > 0 && (
          <div className="flex gap-2 overflow-x-auto">
            {post.mediaUrls.slice(0, 4).map((u) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={u} src={u} alt="" className="h-24 w-24 shrink-0 rounded-lg border object-cover" />
            ))}
          </div>
        )}
        {editor ?? <p className="whitespace-pre-line text-sm text-slate-700">{post.caption}</p>}
        {post.hashtags.length > 0 && <p className="text-xs text-sky-700">{post.hashtags.map((h) => `#${h.replace(/^#/, "")}`).join(" ")}</p>}
        <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
          <Badge variant="outline">{post.contentType.toLowerCase().replace("_", " ")}</Badge>
          <Badge variant="outline">{post.language}</Badge>
          {post.aiGenerated && <Badge variant="default">AI-generated</Badge>}
        </div>
        {post.aiWarnings.length > 0 && (
          <ul className="space-y-1 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
            {post.aiWarnings.map((w) => (
              <li key={w} className="flex gap-1.5">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {w}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (p.kind === "reply") {
    return (
      <div className="space-y-3">
        {p.conversation && (
          <div className="space-y-1.5 rounded-lg bg-slate-50 p-3">
            <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
              {p.conversation.customerName} · {p.conversation.channel.toLowerCase().replace("_", " ")}
              {p.conversation.isMock && <SimulatedBadge />}
            </div>
            {p.conversation.messages.map((m) => (
              <div key={m.id} className={cn("max-w-[85%] rounded-xl px-3 py-1.5 text-sm", m.direction === "INBOUND" ? "bg-white text-slate-800 ring-1 ring-slate-200" : "ml-auto bg-slate-200 text-slate-800")}>
                {m.content}
              </div>
            ))}
          </div>
        )}
        <div>
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <Bot className="h-3.5 w-3.5" /> Reply to send
            {p.reply.confidence !== null && <span className="text-muted-foreground">· confidence {Math.round(p.reply.confidence * 100)}%</span>}
          </p>
          {editor ?? <p className="whitespace-pre-line rounded-xl bg-primary/5 px-3 py-2 text-sm text-slate-800 ring-1 ring-primary/15">{p.reply.text}</p>}
          {p.reply.text !== p.reply.originalText && !editing && <p className="mt-1 text-[11px] text-sky-700">Edited — it will be sent as a team member&apos;s reply.</p>}
          {p.reply.flags.length > 0 && <p className="mt-1.5 text-[11px] text-amber-800">{p.reply.flags.join(" · ")}</p>}
        </div>
      </div>
    );
  }

  if (p.kind === "campaign") {
    const c = p.campaign;
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-slate-900">{c.name}</p>
          {c.isMock && <SimulatedBadge />}
        </div>
        <p className="text-xs text-muted-foreground">
          {c.adAccountName ?? "No ad account"} · status {c.status.toLowerCase().replace("_", " ")}
          {c.healthScore !== null ? ` · health ${c.healthScore}/100` : ""}
        </p>
        {p.change.action === "INCREASE_BUDGET" || p.change.proposedDailyBudget !== null ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-3">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Now</p>
              <p className="text-base font-semibold text-slate-900">{money(p.change.currentDailyBudget, c.currency)}/day</p>
            </div>
            <span className="text-muted-foreground">→</span>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Proposed</p>
              {editor ?? <p className="text-base font-semibold text-emerald-700">{money(p.change.proposedDailyBudget, c.currency)}/day</p>}
            </div>
            {p.change.changePercent !== null && !editing && <Badge variant="success">+{p.change.changePercent}%</Badge>}
          </div>
        ) : (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
            {p.change.action === "LAUNCH" ? "Launch this campaign on Meta (it is created paused; nothing runs until ads are added)." : p.change.action === "RESUME" ? "Resume spending on this campaign." : "Campaign change."}
            {c.dailyBudget !== null ? ` Daily budget ${money(c.dailyBudget, c.currency)}.` : ""}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg border px-3 py-2">
            <p className="text-muted-foreground">Campaign limit</p>
            <p className="font-medium">{c.budgetLimit ? `${money(c.budgetLimit, c.currency)}/day` : "None set"}</p>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <p className="text-muted-foreground">Workspace limit</p>
            <p className="font-medium">{c.workspaceDailyLimit ? `${money(c.workspaceDailyLimit, c.currency)}/day` : "None set"}</p>
          </div>
          {c.last7 && (
            <>
              <div className="rounded-lg border px-3 py-2">
                <p className="text-muted-foreground">Spend, last 7 days</p>
                <p className="font-medium">{money(c.last7.spend, c.currency)}</p>
              </div>
              <div className="rounded-lg border px-3 py-2">
                <p className="text-muted-foreground">Leads · cost per lead</p>
                <p className="font-medium">
                  {c.last7.leads} · {money(c.last7.cpl, c.currency)}
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {editor ?? (summary ? <p className="whitespace-pre-line text-sm text-slate-700">{summary}</p> : null)}
      {p.fields.length > 0 ? (
        <dl className="grid grid-cols-2 gap-2 text-xs">
          {p.fields.map((f) => (
            <div key={f.key} className="rounded-lg border px-3 py-2">
              <dt className="text-muted-foreground">{f.key}</dt>
              <dd className="mt-0.5 break-words font-medium text-slate-800">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        !editing && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Clock className="h-4 w-4" /> No linked record. Approving records the decision and creates a follow-up task; nothing is sent automatically.
          </p>
        )
      )}
    </div>
  );
}
