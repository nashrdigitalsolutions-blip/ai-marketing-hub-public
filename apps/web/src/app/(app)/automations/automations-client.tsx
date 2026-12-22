"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, CircleAlert, Clock, FileJson, KeyRound, Loader2, Play, RefreshCw, ShieldCheck, Webhook, Workflow, XCircle, Zap } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { errorText } from "@/components/content/post-shared";
import type { AutomationLogDto, WorkflowDto } from "@/lib/services/automations";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

const STATUS: Record<string, { label: string; variant: BadgeProps["variant"]; icon: typeof CheckCircle2 }> = {
  SUCCESS: { label: "Success", variant: "success", icon: CheckCircle2 },
  FAILED: { label: "Failed", variant: "danger", icon: XCircle },
  RUNNING: { label: "Running", variant: "info", icon: Loader2 },
  SKIPPED: { label: "Skipped", variant: "secondary", icon: CircleAlert },
};

const TRIGGER: Record<string, { label: string; icon: typeof Clock }> = {
  SCHEDULE: { label: "Scheduled", icon: Clock },
  WEBHOOK: { label: "Webhook", icon: Webhook },
  EVENT: { label: "On event", icon: Zap },
};

function cronLabel(cron: string | null) {
  if (!cron) return null;
  const known: Record<string, string> = {
    "*/5 * * * *": "every 5 minutes",
    "*/15 * * * *": "every 15 minutes",
    "0 * * * *": "every hour",
    "0 */6 * * *": "every 6 hours",
    "0 8 * * *": "daily at 08:00",
    "0 9 * * *": "daily at 09:00",
  };
  return known[cron] ?? cron;
}

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

export function AutomationsClient(props: { workflows: WorkflowDto[]; logs: AutomationLogDto[]; apiKeyConfigured: boolean; appUrl: string; canManage: boolean }) {
  const router = useRouter();
  const [workflows, setWorkflows] = React.useState(props.workflows);
  const [logs, setLogs] = React.useState(props.logs);
  const [filter, setFilter] = React.useState<{ workflow: string; status: string }>({ workflow: "", status: "" });
  const [running, setRunning] = React.useState<string | null>(null);
  const [loadingLogs, setLoadingLogs] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(props.logs.length >= 40);

  const loadLogs = React.useCallback(
    async (append = false) => {
      setLoadingLogs(true);
      const sp = new URLSearchParams();
      if (filter.workflow) sp.set("workflow", filter.workflow);
      if (filter.status) sp.set("status", filter.status);
      if (append && logs.length) sp.set("before", logs[logs.length - 1]!.createdAt);
      try {
        const r = await apiFetch<{ logs: AutomationLogDto[] }>(`/api/v1/automations/logs?${sp}`);
        setLogs((prev) => (append ? [...prev, ...r.logs] : r.logs));
        setHasMore(r.logs.length >= 40);
      } catch (err) {
        toast.error(errorText(err));
      } finally {
        setLoadingLogs(false);
      }
    },
    [filter, logs],
  );

  const firstFilter = React.useRef(true);
  React.useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    void loadLogs(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function refreshWorkflows() {
    const r = await apiFetch<{ workflows: WorkflowDto[] }>("/api/v1/automations");
    setWorkflows(r.workflows);
  }

  async function toggle(w: WorkflowDto, isActive: boolean) {
    setWorkflows((prev) => prev.map((x) => (x.key === w.key ? { ...x, isActive } : x)));
    try {
      await apiFetch(`/api/v1/automations/${w.key}`, { method: "PATCH", body: { isActive } });
      toast.success(`${w.name} turned ${isActive ? "on" : "off"}.`);
    } catch (err) {
      setWorkflows((prev) => prev.map((x) => (x.key === w.key ? { ...x, isActive: !isActive } : x)));
      toast.error(errorText(err));
    }
  }

  async function run(w: WorkflowDto) {
    setRunning(w.key);
    try {
      const r = await apiFetch<{ message: string }>(`/api/v1/automations/${w.key}/run`, { method: "POST" });
      toast.success(`${w.name}: ${r.message}`);
      await Promise.all([refreshWorkflows(), loadLogs(false)]);
      router.refresh();
    } catch (err) {
      toast.error(errorText(err));
      await Promise.all([refreshWorkflows(), loadLogs(false)]).catch(() => undefined);
    } finally {
      setRunning(null);
    }
  }

  const active = workflows.filter((w) => w.isActive).length;
  const failures = workflows.reduce((s, w) => s + w.failures7d, 0);

  return (
    <div>
      <PageHeader
        title="Automation Workflows"
        description="The ten workflows that keep publishing, inbox, leads, ads and reports running. They run in the worker (npm run worker) and can be triggered by self-hosted n8n through the API. Routine, low-risk work runs on its own; anything important ends up in the Approval Center."
        actions={
          props.apiKeyConfigured ? (
            <Badge variant="success" className="px-2.5 py-1 text-xs">
              <KeyRound /> n8n API key configured
            </Badge>
          ) : (
            <Badge variant="warning" className="px-2.5 py-1 text-xs">
              <KeyRound /> AUTOMATION_API_KEY not set
            </Badge>
          )
        }
      />

      <div className="grid grid-cols-3 gap-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Turned on</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {active}
            <span className="text-base font-normal text-muted-foreground">/{workflows.length}</span>
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Runs logged, 7 days</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">{workflows.reduce((s, w) => s + w.runs7d, 0)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Failures, 7 days</p>
          <p className={cn("mt-1 text-2xl font-semibold", failures ? "text-red-600" : "text-slate-900")}>{failures}</p>
        </Card>
      </div>

      <div className="mt-6 grid gap-3 lg:grid-cols-2">
        {workflows.map((w) => {
          const t = TRIGGER[w.trigger] ?? TRIGGER.EVENT!;
          const s = w.lastStatus ? STATUS[w.lastStatus] : null;
          return (
            <Card key={w.key} className={cn("flex flex-col p-4 transition", !w.isActive && "bg-slate-50/80")}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1", w.isActive ? "bg-indigo-50 text-indigo-600 ring-indigo-100" : "bg-slate-100 text-slate-400 ring-slate-200")}>
                    <Workflow className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium leading-snug text-slate-900">{w.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <t.icon className="h-3 w-3" /> {t.label}
                        {w.schedule ? ` · ${cronLabel(w.schedule)}` : ""}
                      </span>
                      {w.file && (
                        <span className="inline-flex items-center gap-1">
                          <FileJson className="h-3 w-3" /> automations/{w.file}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
                <Switch checked={w.isActive} onCheckedChange={(v) => void toggle(w, v)} disabled={!props.canManage} label={`${w.name} ${w.isActive ? "on" : "off"}`} />
              </div>
              {w.description && <p className="mt-3 text-sm text-slate-600">{w.description}</p>}
              {w.safety && (
                <p className="mt-2 flex gap-1.5 text-xs text-slate-500">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> {w.safety}
                </p>
              )}
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {s ? (
                    <Badge variant={s.variant}>
                      <s.icon /> {s.label}
                    </Badge>
                  ) : (
                    <Badge variant="secondary">Not run yet</Badge>
                  )}
                  <span>last run {ago(w.lastRunAt)}</span>
                  <span>· {w.runs7d} logged this week</span>
                  {w.failures7d > 0 && <span className="text-red-600">· {w.failures7d} failed</span>}
                </div>
                {props.canManage && w.runnable && (
                  <Button size="sm" variant="outline" onClick={() => void run(w)} disabled={running !== null || !w.isActive} title={w.isActive ? undefined : "Turn it on to run it"}>
                    {running === w.key ? <Loader2 className="animate-spin" /> : <Play />} Run now
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="mt-6 overflow-hidden">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-slate-900">Run history</h2>
            <p className="text-xs text-muted-foreground">Every run that did something, plus every failure and manual run.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={filter.workflow} onChange={(e) => setFilter((f) => ({ ...f, workflow: e.target.value }))} className="h-9 rounded-md border bg-white px-2 text-sm" aria-label="Workflow">
              <option value="">All workflows</option>
              {workflows.map((w) => (
                <option key={w.key} value={w.key}>
                  {w.name}
                </option>
              ))}
            </select>
            <select value={filter.status} onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))} className="h-9 rounded-md border bg-white px-2 text-sm" aria-label="Status">
              <option value="">Any status</option>
              <option value="SUCCESS">Success</option>
              <option value="FAILED">Failed</option>
              <option value="RUNNING">Running</option>
              <option value="SKIPPED">Skipped</option>
            </select>
            <Button size="icon" variant="outline" onClick={() => void loadLogs(false)} aria-label="Refresh" disabled={loadingLogs}>
              <RefreshCw className={cn(loadingLogs && "animate-spin")} />
            </Button>
          </div>
        </div>
        <ul className={cn("divide-y transition-opacity", loadingLogs && "opacity-60")}>
          {logs.map((l) => {
            const s = STATUS[l.status] ?? STATUS.SKIPPED!;
            return (
              <li key={l.id} className="flex items-start gap-3 px-4 py-2.5">
                <s.icon className={cn("mt-0.5 h-4 w-4 shrink-0", l.status === "SUCCESS" ? "text-emerald-600" : l.status === "FAILED" ? "text-red-600" : "text-slate-400")} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-800">{l.message ?? l.event}</p>
                  <p className="text-xs text-muted-foreground">
                    {l.workflowName ?? "System"} · {l.event} · {new Date(l.createdAt).toLocaleString()}
                    {l.durationMs !== null ? ` · ${l.durationMs < 1000 ? `${l.durationMs} ms` : `${(l.durationMs / 1000).toFixed(1)} s`}` : ""}
                  </p>
                </div>
              </li>
            );
          })}
          {logs.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">No runs match.</li>}
        </ul>
        {hasMore && (
          <div className="border-t p-3 text-center">
            <Button size="sm" variant="ghost" onClick={() => void loadLogs(true)} disabled={loadingLogs}>
              Load older runs
            </Button>
          </div>
        )}
      </Card>

      <Card className="mt-6 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <FileJson className="h-4 w-4 text-indigo-600" /> Connect self-hosted n8n (free)
        </h2>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
          <li>
            Set <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">AUTOMATION_API_KEY</code> in the project&apos;s .env to a long random value (24+ characters), then start n8n:{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">docker compose --env-file .env -f infrastructure/docker-compose.yml up -d n8n</code> and open http://localhost:5678.
          </li>
          <li>
            The container receives only <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">AIMH_API_KEY</code> (that key) and{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">AIMH_API_BASE_URL</code> (default http://host.docker.internal:3000/api/v1; for this deployment use {props.appUrl}/api/v1).
          </li>
          <li>Workflows → Import from file → pick a file from the project&apos;s automations/ folder. Repeat for each of the ten files, then activate them.</li>
          <li>Each workflow calls this app&apos;s API only. No database passwords or Meta tokens are stored in n8n; turning a workflow off here makes its runs skip.</li>
        </ol>
        <p className="mt-3 text-xs text-muted-foreground">Free hosting can&apos;t promise 24/7 automation: keep the worker or n8n running on a machine that stays on, or use the cron endpoint with Windows Task Scheduler.</p>
      </Card>
    </div>
  );
}
