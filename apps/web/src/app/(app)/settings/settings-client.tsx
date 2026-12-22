"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bot, CheckCircle2, Database, KeyRound, Laptop, Loader2, Plus, RefreshCw, Share2, XCircle } from "lucide-react";
import { canAssignRole, canManageUser, ROLE_LABELS, ROLES, type Role } from "@aimh/shared";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch } from "@/lib/client-api";
import { initials, timeAgo } from "@/lib/utils";

export function ChangePasswordForm() {
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await apiFetch("/api/v1/auth/password", { method: "POST", body: { currentPassword, newPassword } });
      toast.success("Password updated. Other sessions were signed out.");
      setCurrent("");
      setNew("");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="cur">Current password</Label>
        <Input id="cur" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="new">New password</Label>
        <Input id="new" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNew(e.target.value)} />
        <p className="text-xs text-muted-foreground">At least 10 characters with upper and lower case letters and a number.</p>
      </div>
      <Button type="submit" disabled={loading || !currentPassword || !newPassword}>
        {loading && <Loader2 className="animate-spin" />} Update password
      </Button>
    </form>
  );
}

export function OrganizationForm({
  initial,
  canEdit,
}: {
  initial: { name: string; timezone: string; currency: string; adSpendDailyLimit: number };
  canEdit: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await apiFetch("/api/v1/organization", { method: "PATCH", body: form });
      toast.success("Workspace settings saved");
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="oname">Workspace name</Label>
        <Input id="oname" disabled={!canEdit} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="tz">Time zone</Label>
        <NativeSelect id="tz" disabled={!canEdit} value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
          {["Asia/Karachi", "Asia/Dubai", "Asia/Kolkata", "Europe/London", "America/New_York", "UTC"].map((tz) => (
            <option key={tz}>{tz}</option>
          ))}
        </NativeSelect>
      </div>
      <div className="space-y-2">
        <Label htmlFor="cur">Currency</Label>
        <Input id="cur" disabled={!canEdit} maxLength={3} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="limit">Daily ad-spend hard limit ({form.currency})</Label>
        <Input
          id="limit"
          type="number"
          min={0}
          disabled={!canEdit}
          value={form.adSpendDailyLimit}
          onChange={(e) => setForm({ ...form, adSpendDailyLimit: Number(e.target.value) })}
        />
        <p className="text-xs text-muted-foreground">The Ads agent can never recommend or request a daily budget above this amount. 0 disables budget recommendations.</p>
      </div>
      {canEdit && (
        <div className="sm:col-span-2">
          <Button type="submit" disabled={loading}>
            {loading && <Loader2 className="animate-spin" />} Save changes
          </Button>
        </div>
      )}
    </form>
  );
}

interface TeamUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: string;
  lastLoginAt: string | null;
}

export function TeamManager({ users, actorRole, currentUserId, canManage }: { users: TeamUser[]; actorRole: Role; currentUserId: string; canManage: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const assignable = ROLES.filter((r) => canAssignRole(actorRole, r));

  async function patch(id: string, body: Record<string, unknown>, success: string) {
    setBusy(id);
    try {
      await apiFetch(`/api/v1/users/${id}`, { method: "PATCH", body });
      toast.success(success);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Team members</CardTitle>
          <CardDescription>{users.length} people in this workspace</CardDescription>
        </div>
        {canManage && <AddUserDialog roles={assignable} />}
      </CardHeader>
      <CardContent className="px-0 pb-2">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-5">Member</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last sign-in</TableHead>
              {canManage && <TableHead className="pr-5 text-right">Actions</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => {
              const manageable = canManage && u.id !== currentUserId && canManageUser(actorRole, u.role);
              return (
                <TableRow key={u.id}>
                  <TableCell className="pl-5">
                    <div className="flex items-center gap-3">
                      <Avatar className="h-8 w-8">
                        <AvatarFallback className="bg-indigo-50 text-indigo-700">{initials(u.name)}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="font-medium">
                          {u.name} {u.id === currentUserId && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">{u.email}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    {manageable ? (
                      <NativeSelect
                        aria-label={`Role for ${u.name}`}
                        wrapperClassName="w-32"
                        className="h-8 text-xs"
                        value={u.role}
                        disabled={busy === u.id}
                        onChange={(e) => patch(u.id, { role: e.target.value }, `${u.name} is now ${ROLE_LABELS[e.target.value as Role]}`)}
                      >
                        {assignable.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </NativeSelect>
                    ) : (
                      <Badge variant={u.role === "OWNER" ? "default" : "secondary"}>{ROLE_LABELS[u.role]}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.status === "ACTIVE" ? "success" : "secondary"}>{u.status.toLowerCase()}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : "Never"}</TableCell>
                  {canManage && (
                    <TableCell className="pr-5 text-right">
                      {manageable && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy === u.id}
                          onClick={() =>
                            patch(u.id, { status: u.status === "ACTIVE" ? "DISABLED" : "ACTIVE" }, u.status === "ACTIVE" ? `${u.name} disabled` : `${u.name} re-enabled`)
                          }
                        >
                          {u.status === "ACTIVE" ? "Disable" : "Enable"}
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function AddUserDialog({ roles }: { roles: Role[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: (roles.includes("AGENT") ? "AGENT" : roles[roles.length - 1]) as Role });
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await apiFetch("/api/v1/users", { method: "POST", body: form });
      toast.success(`${form.name} added as ${ROLE_LABELS[form.role]}`);
      setOpen(false);
      setForm({ ...form, name: "", email: "", password: "" });
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Add member
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Add team member</DialogTitle>
        <DialogDescription>Share the temporary password securely and ask them to change it after signing in.</DialogDescription>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="n">Full name</Label>
              <Input id="n" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="r">Role</Label>
              <NativeSelect id="r" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="e">Email</Label>
            <Input id="e" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="p">Temporary password</Label>
            <Input id="p" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading && <Loader2 className="animate-spin" />} Add member
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  lastSeenAt: string;
  createdAt: string;
  current: boolean;
}

function describeAgent(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export function SessionsCard() {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const load = useCallback(() => {
    apiFetch<{ sessions: SessionRow[] }>("/api/v1/sessions")
      .then((r) => setSessions(r.sessions))
      .catch((e) => toast.error(e.message));
  }, []);
  useEffect(load, [load]);

  async function revokeOthers() {
    try {
      const r = await apiFetch<{ revoked: number }>("/api/v1/sessions", { method: "DELETE" });
      toast.success(`Signed out ${r.revoked} other session(s)`);
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Active sessions</CardTitle>
          <CardDescription>Devices currently signed in to your account</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={revokeOthers} disabled={!sessions || sessions.length < 2}>
          Sign out others
        </Button>
      </CardHeader>
      <CardContent className="px-2">
        {!sessions ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <ul className="divide-y">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary">
                  <Laptop className="h-4 w-4 text-slate-600" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">
                    {describeAgent(s.userAgent)} {s.current && <Badge variant="success" className="ml-1">This device</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {s.ipAddress ?? "unknown IP"} · active {timeAgo(s.lastSeenAt)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

interface Health {
  status: string;
  database: { ok: boolean; latencyMs?: number; error?: string };
  ai?: { provider: string; ok: boolean; baseUrl?: string; models: string[]; configuredModel: string; modelAvailable: boolean; error?: string };
  meta?: { mode: string; appConfigured: boolean; graphVersion: string };
  tokenEncryptionConfigured?: boolean;
}

function StatusRow({ ok, warn, icon: Icon, title, detail }: { ok: boolean; warn?: boolean; icon: typeof Database; title: string; detail: React.ReactNode }) {
  return (
    <div className="flex gap-4 rounded-xl border p-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary">
        <Icon className="h-5 w-5 text-slate-600" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 font-medium">
          {title}
          {ok && !warn ? (
            <Badge variant="success">
              <CheckCircle2 /> Healthy
            </Badge>
          ) : warn ? (
            <Badge variant="warning">Action needed</Badge>
          ) : (
            <Badge variant="danger">
              <XCircle /> Unavailable
            </Badge>
          )}
        </div>
        <div className="mt-1 text-sm text-muted-foreground">{detail}</div>
      </div>
    </div>
  );
}

export function SystemStatus() {
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setHealth(await apiFetch<Health>("/api/v1/health"));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card className="max-w-3xl">
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>System status</CardTitle>
          <CardDescription>Live checks of the local services this platform depends on</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : ""} /> Re-check
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!health ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <StatusRow
              ok={health.database.ok}
              icon={Database}
              title="PostgreSQL"
              detail={health.database.ok ? `Connected · ${health.database.latencyMs}ms query latency` : health.database.error}
            />
            {health.ai && (
              <StatusRow
                ok={health.ai.ok}
                warn={health.ai.ok && !health.ai.modelAvailable}
                icon={Bot}
                title={health.ai.provider === "mock" ? "AI provider: Mock (simulated)" : health.ai.provider === "groq" ? "AI provider: Groq" : "AI provider: Ollama"}
                detail={
                  health.ai.provider === "mock" ? (
                    "AI output is simulated and labelled. Set AI_PROVIDER to groq or ollama to use a real model."
                  ) : health.ai.ok ? (
                    <>
                      {health.ai.baseUrl} · model <code className="rounded bg-secondary px-1">{health.ai.configuredModel}</code>{" "}
                      {health.ai.modelAvailable ? "is ready" : "is not pulled yet"}
                      {health.ai.models.length > 0 && <> · installed: {health.ai.models.join(", ")}</>}
                      {health.ai.error && <div className="mt-1 text-amber-700">{health.ai.error}</div>}
                    </>
                  ) : health.ai.provider === "groq" ? (
                    <>{health.ai.error}</>
                  ) : (
                    <>
                      {health.ai.error}
                      <div className="mt-1">
                        Install Ollama from ollama.com, then run <code className="rounded bg-secondary px-1">ollama pull {health.ai.configuredModel}</code>.
                      </div>
                    </>
                  )
                }
              />
            )}
            {health.meta && (
              <StatusRow
                ok={health.meta.mode === "live" ? health.meta.appConfigured : true}
                warn={health.meta.mode === "mock"}
                icon={Share2}
                title={`Meta Graph API · ${health.meta.mode === "mock" ? "Mock mode" : "Live mode"}`}
                detail={
                  health.meta.mode === "mock"
                    ? "Posts, messages, comments and ad metrics are simulated. See docs/meta-api-setup.md to switch to live mode."
                    : health.meta.appConfigured
                      ? `Meta app configured · Graph API ${health.meta.graphVersion}`
                      : "META_MODE=live but META_APP_ID / META_APP_SECRET are missing."
                }
              />
            )}
            <StatusRow
              ok={Boolean(health.tokenEncryptionConfigured)}
              icon={KeyRound}
              title="Token encryption"
              detail={
                health.tokenEncryptionConfigured
                  ? "Meta access tokens are encrypted at rest with AES-256-GCM."
                  : "TOKEN_ENCRYPTION_KEY is missing — social accounts cannot be connected until it is set."
              }
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
