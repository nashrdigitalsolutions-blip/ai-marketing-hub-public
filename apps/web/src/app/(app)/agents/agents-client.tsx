"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Bot, CheckCircle2, ChevronDown, Cpu, FlaskConical, Inbox, Loader2, Save, ShieldCheck, XCircle } from "lucide-react";
import type { AgentSettingDto } from "@/lib/services/agents";
import { PageHeader } from "@/components/page-header";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

interface BrandGroup {
  brand: { id: string; name: string; primaryColor: string };
  agents: AgentSettingDto[];
}

interface Activity {
  days: number;
  support: { autoReplied: number; sentForApproval: number; escalated: number; ignoredSpam: number };
  recent: { id: string; event: string; status: string; message: string | null; createdAt: string }[];
}

interface AiStatus {
  provider: string;
  ok: boolean;
  baseUrl?: string;
  models: string[];
  configuredModel: string;
  modelAvailable: boolean;
  error?: string;
  simulated: boolean;
}

export function AgentsClient({
  groups,
  activity,
  ai,
  builtThroughPhase,
  canEdit,
  timeZone,
}: {
  groups: BrandGroup[];
  activity: Activity;
  ai: AiStatus;
  builtThroughPhase: number;
  canEdit: boolean;
  timeZone: string;
}) {
  return (
    <>
      <PageHeader
        title="AI Agents"
        description="Each brand has its own agents. They only use that brand's knowledge, and anything important or uncertain goes to a person first."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/inbox">
              <Inbox /> Open inbox
            </Link>
          </Button>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Cpu className="h-4 w-4 text-primary" /> AI model
          </div>
          {ai.provider === "mock" ? (
            <div className="mt-3 space-y-2 text-sm">
              <SimulatedBadge label="Simulated AI (AI_PROVIDER=mock)" />
              <p className="text-muted-foreground">Agents use the built-in grounded simulator. Set AI_PROVIDER to groq or ollama to use a real model.</p>
            </div>
          ) : ai.ok ? (
            <div className="mt-3 space-y-1.5 text-sm">
              <p className="flex items-center gap-1.5 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> {ai.provider === "groq" ? "Groq" : "Ollama"} connected
              </p>
              <p className="text-muted-foreground">
                Default model <code className="rounded bg-slate-100 px-1">{ai.configuredModel}</code>{" "}
                {ai.modelAvailable ? "is ready." : "is not available."}
              </p>
              {!ai.modelAvailable && ai.provider === "ollama" ? (
                <p className="text-xs text-amber-700">
                  Run <code className="rounded bg-amber-50 px-1">ollama pull {ai.configuredModel}</code>
                </p>
              ) : null}
            </div>
          ) : ai.provider === "groq" ? (
            <div className="mt-3 space-y-2 text-sm">
              <p className="flex items-center gap-1.5 text-amber-700">
                <XCircle className="h-4 w-4" /> Groq not connected
              </p>
              <p className="text-muted-foreground">{ai.error}. Check GROQ_API_KEY, then redeploy.</p>
            </div>
          ) : (
            <div className="mt-3 space-y-2 text-sm">
              <p className="flex items-center gap-1.5 text-amber-700">
                <XCircle className="h-4 w-4" /> Ollama not reachable
              </p>
              <p className="text-muted-foreground">Agents fall back to the simulated, grounded generator and label their output as simulated.</p>
              <p className="text-xs text-muted-foreground">
                Start Ollama, then run <code className="rounded bg-slate-100 px-1">ollama pull {ai.configuredModel}</code>.
              </p>
            </div>
          )}
        </Card>

        <Card className="p-5 lg:col-span-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Bot className="h-4 w-4 text-primary" /> Support agent — last {activity.days} days
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Answered automatically", activity.support.autoReplied, "text-emerald-700"],
              ["Sent for approval", activity.support.sentForApproval, "text-amber-700"],
              ["Escalated to a human", activity.support.escalated, "text-red-700"],
              ["Ignored as spam", activity.support.ignoredSpam, "text-slate-600"],
            ].map(([label, value, tone]) => (
              <div key={label as string} className="rounded-lg border bg-slate-50/60 p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className={cn("mt-1 text-2xl font-semibold tabular-nums", tone as string)}>{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {groups.length === 0 ? (
            <Card className="p-6 text-sm text-muted-foreground">Create a brand first; each brand gets its own set of agents.</Card>
          ) : (
            groups.map((g) => (
              <Card key={g.brand.id} className="overflow-hidden">
                <div className="flex items-center gap-2 border-b px-5 py-3">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: g.brand.primaryColor }} aria-hidden />
                  <h2 className="font-semibold text-slate-900">{g.brand.name}</h2>
                  <span className="text-xs text-muted-foreground">· {g.agents.filter((a) => a.isEnabled).length} of {g.agents.length} agents on</span>
                </div>
                <ul className="divide-y">
                  {g.agents.map((a) => (
                    <li key={a.id}>
                      <AgentRow agent={a} canEdit={canEdit} upcoming={a.phase > builtThroughPhase} />
                    </li>
                  ))}
                </ul>
              </Card>
            ))
          )}
        </div>

        <Card className="h-fit p-5">
          <h2 className="text-sm font-semibold text-slate-900">Recent agent activity</h2>
          {activity.recent.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Nothing yet. Simulate a message in the inbox to see the support agent work.</p>
          ) : (
            <ol className="mt-3 space-y-3">
              {activity.recent.map((r) => (
                <li key={r.id} className="text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className={cn("h-1.5 w-1.5 rounded-full", r.status === "FAILED" ? "bg-red-500" : r.status === "RUNNING" ? "bg-amber-500" : "bg-emerald-500")} aria-hidden />
                    <span className="font-medium text-slate-700">{r.event}</span>
                    <span className="ml-auto text-muted-foreground">
                      {new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(r.createdAt))}
                    </span>
                  </div>
                  {r.message ? <p className="mt-0.5 line-clamp-2 pl-3 text-muted-foreground">{r.message}</p> : null}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}

function AgentRow({ agent, canEdit, upcoming }: { agent: AgentSettingDto; canEdit: boolean; upcoming: boolean }) {
  const [a, setA] = useState(agent);
  const [form, setForm] = useState(agent);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  async function save(patch: Partial<AgentSettingDto>, quiet = false) {
    setSaving(true);
    try {
      const r = await apiFetch<{ agent: AgentSettingDto }>(`/api/v1/agents/${a.id}`, { method: "PATCH", body: patch });
      setA(r.agent);
      setForm(r.agent);
      if (!quiet) toast.success(`${r.agent.name} updated`);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
      setForm(a);
      return false;
    } finally {
      setSaving(false);
    }
  }

  const dirty =
    form.confidenceThreshold !== a.confidenceThreshold ||
    form.model !== a.model ||
    form.provider !== a.provider ||
    form.temperature !== a.temperature ||
    (form.instructions ?? "") !== (a.instructions ?? "");

  return (
    <div className={cn("px-5 py-4", !a.isEnabled && "bg-slate-50/50")}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-slate-900">{a.name}</p>
            {upcoming ? <Badge variant="outline">Automation arrives in phase {a.phase}</Badge> : null}
            {a.provider === "MOCK" ? <SimulatedBadge label="Simulated" /> : null}
            {a.canAutoExecute && a.autoExecute ? (
              <Badge variant="success">
                <ShieldCheck /> {a.usesThreshold ? `Auto ≥ ${Math.round(a.confidenceThreshold * 100)}%` : (a.autoLabel ?? "Auto")}
              </Badge>
            ) : (
              <Badge variant="secondary">Human approval</Badge>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{a.description}</p>
        </div>
        <div className="flex items-center gap-4">
          {a.canAutoExecute ? (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <Switch
                label={`Auto-reply for ${a.name}`}
                checked={a.autoExecute}
                disabled={!canEdit || saving || !a.isEnabled}
                onCheckedChange={(v) => void save({ autoExecute: v })}
              />
              Auto
            </label>
          ) : null}
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <Switch label={`Turn ${a.name} on or off`} checked={a.isEnabled} disabled={!canEdit || saving} onCheckedChange={(v) => void save({ isEnabled: v })} />
            On
          </label>
          <Button variant="ghost" size="icon" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${a.name} settings`}>
            <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
          </Button>
        </div>
      </div>

      {open ? (
        <div className="mt-4 grid gap-4 rounded-lg border bg-white p-4 sm:grid-cols-2">
          {a.canAutoExecute && !a.usesThreshold && a.autoHelp ? <p className="text-xs text-muted-foreground sm:col-span-2">{a.autoHelp}</p> : null}
          {a.canAutoExecute && a.usesThreshold ? (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={`th-${a.id}`}>Auto-reply only when the AI is at least {Math.round(form.confidenceThreshold * 100)}% confident</Label>
              <input
                id={`th-${a.id}`}
                type="range"
                min={50}
                max={99}
                step={1}
                value={Math.round(form.confidenceThreshold * 100)}
                disabled={!canEdit}
                onChange={(e) => setForm({ ...form, confidenceThreshold: Number(e.target.value) / 100 })}
                className="w-full accent-[hsl(var(--primary))]"
              />
              <p className="text-xs text-muted-foreground">
                Below this, replies wait for approval. Complaints, refunds and order-status questions are always escalated, whatever the confidence.
              </p>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor={`pr-${a.id}`}>Engine</Label>
            <NativeSelect id={`pr-${a.id}`} value={form.provider} disabled={!canEdit} onChange={(e) => setForm({ ...form, provider: e.target.value as AgentSettingDto["provider"] })}>
              <option value="OLLAMA">Live AI model</option>
              <option value="MOCK">Simulated (no model)</option>
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`md-${a.id}`}>Model</Label>
            <Input id={`md-${a.id}`} value={form.model} disabled={!canEdit || form.provider === "MOCK"} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`tp-${a.id}`}>Creativity ({form.temperature.toFixed(1)})</Label>
            <input
              id={`tp-${a.id}`}
              type="range"
              min={0}
              max={1.5}
              step={0.1}
              value={form.temperature}
              disabled={!canEdit}
              onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
              className="w-full accent-[hsl(var(--primary))]"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={`in-${a.id}`}>Extra guidance for this agent</Label>
            <Textarea
              id={`in-${a.id}`}
              rows={3}
              value={form.instructions ?? ""}
              disabled={!canEdit}
              placeholder="e.g. Always greet with Assalam o Alaikum. Mention that we reply within business hours."
              onChange={(e) => setForm({ ...form, instructions: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">Treated as guidance only; it cannot override the safety rules or let the AI invent facts.</p>
          </div>
          {canEdit ? (
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button variant="ghost" size="sm" onClick={() => setForm(a)} disabled={!dirty || saving}>
                Reset
              </Button>
              <Button
                size="sm"
                disabled={!dirty || saving}
                onClick={() =>
                  void save({
                    confidenceThreshold: form.confidenceThreshold,
                    provider: form.provider,
                    model: form.model,
                    temperature: form.temperature,
                    instructions: form.instructions ?? "",
                  })
                }
              >
                {saving ? <Loader2 className="animate-spin" /> : <Save />} Save
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground sm:col-span-2">
              <FlaskConical className="h-3.5 w-3.5" /> Only owners and admins can change agent settings.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
