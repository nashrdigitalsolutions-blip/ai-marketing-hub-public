"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FlaskConical,
  Link2,
  Loader2,
  Plug,
  RefreshCw,
  ShieldCheck,
  Unplug,
  Users,
  XCircle,
} from "lucide-react";
import { formatCompact } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon } from "@/components/platform-icon";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { apiFetch } from "@/lib/client-api";
import { cn, initials, timeAgo } from "@/lib/utils";
import type { SocialAccountDto } from "@/lib/services/social-accounts";

type Brand = { id: string; name: string; primaryColor: string };

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: "Connection cancelled on Facebook. Nothing was connected.",
  denied: "Facebook did not grant access. Nothing was connected.",
  missing: "The connection session was not found. Please start again.",
  invalid: "The connection session was invalid. Please start again.",
  expired: "The connection took longer than 10 minutes. Please start again.",
  state_mismatch: "Security check failed (state mismatch). Please start again.",
  wrong_user: "The connection was started by a different user.",
  missing_code: "Facebook did not return an authorization code.",
  not_configured: "Live Meta mode is not configured on the server.",
  no_pages: "No Facebook Pages were granted. Select at least one Page in the Facebook dialog.",
  account_not_granted: "The account you are reconnecting was not included in the permissions you granted.",
  exchange_failed: "Meta rejected the connection. Check the app settings and try again.",
  forbidden: "You do not have permission to connect accounts.",
};

export function AccountsClient(props: {
  accounts: SocialAccountDto[];
  brands: Brand[];
  allBrands: { id: string; name: string }[];
  defaultBrandId: string | null;
  mode: "mock" | "live";
  liveProblems: string[];
  scopes: { scope: string; description: string }[];
  canConnect: boolean;
  canTogglePublishing: boolean;
  notice: { connected: number | null; skipped: number | null; error: string | null };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [connectFor, setConnectFor] = useState<{ brandId: string | null; account?: SocialAccountDto } | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const shown = useRef(false);

  // Show the OAuth outcome once, then clean the URL.
  useEffect(() => {
    if (shown.current) return;
    const { connected, skipped, error } = props.notice;
    if (connected === null && error === null) return;
    shown.current = true;
    if (error) toast.error(ERROR_MESSAGES[error] ?? "Could not connect accounts.");
    else toast.success(`Connected ${connected} account${connected === 1 ? "" : "s"}${skipped ? ` · ${skipped} skipped (already linked to another brand)` : ""}.`);
    router.replace(pathname);
  }, [props.notice, router, pathname]);

  const active = props.accounts.filter((a) => a.status !== "DISCONNECTED");
  const stats = useMemo(
    () => ({
      instagram: active.filter((a) => a.platform === "INSTAGRAM").length,
      facebook: active.filter((a) => a.platform === "FACEBOOK").length,
      attention: active.filter((a) => a.needsReconnect).length,
      publishing: active.filter((a) => a.publishEnabled).length,
    }),
    [active],
  );

  async function checkAll() {
    setCheckingAll(true);
    try {
      const r = await apiFetch<{ checked: number; healthy: number; needAttention: unknown[] }>("/api/v1/social-accounts/check-all", { method: "POST" });
      toast.success(`Checked ${r.checked} accounts · ${r.healthy} healthy · ${r.needAttention.length} need attention`);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setCheckingAll(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow={
          props.mode === "mock" ? (
            <SimulatedBadge label="Mock Social API mode" />
          ) : (
            <Badge variant="success">
              <ShieldCheck /> Live Meta Graph API
            </Badge>
          )
        }
        title="Social Accounts"
        description="Instagram professional accounts and Facebook Pages, connected through official Meta OAuth. Tokens are encrypted on the server and never sent to the browser."
        actions={
          <>
            <Button variant="outline" onClick={checkAll} disabled={checkingAll || active.length === 0}>
              {checkingAll ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check all tokens
            </Button>
            {props.canConnect && (
              <Button onClick={() => setConnectFor({ brandId: props.defaultBrandId })} disabled={props.allBrands.length === 0}>
                <Plug /> Connect accounts
              </Button>
            )}
          </>
        }
      />

      {props.mode === "mock" && (
        <div className="mb-5 flex gap-3 rounded-xl border border-dashed border-amber-300 bg-amber-50/70 p-4 text-sm text-amber-900">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <span className="font-medium">Simulated connections.</span> The server runs with <code className="rounded bg-amber-100 px-1">META_MODE=mock</code>, so
            connecting creates simulated accounts with simulated tokens. Nothing is sent to Instagram or Facebook. Set up a Meta app and switch to live mode to connect
            real accounts (see <code className="rounded bg-amber-100 px-1">docs/meta-api-setup.md</code>).
          </p>
        </div>
      )}
      {props.liveProblems.length > 0 && (
        <div className="mb-5 flex gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <span className="font-medium">Live mode is not ready:</span> {props.liveProblems.join(", ")}. Connecting is disabled until these are set.
          </p>
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Instagram accounts" value={stats.instagram} icon={<PlatformIcon platform="INSTAGRAM" withBg />} />
        <Stat label="Facebook Pages" value={stats.facebook} icon={<PlatformIcon platform="FACEBOOK" withBg />} />
        <Stat
          label="Need attention"
          value={stats.attention}
          icon={
            <span className={cn("inline-flex h-7 w-7 items-center justify-center rounded-lg", stats.attention ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700")}>
              {stats.attention ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            </span>
          }
        />
        <Stat
          label="Selected for publishing"
          value={stats.publishing}
          icon={
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
              <Link2 className="h-3.5 w-3.5" />
            </span>
          }
        />
      </div>

      {props.brands.length === 0 ? (
        <Card className="p-10 text-center text-sm text-muted-foreground">Create a brand in Brand Knowledge before connecting accounts.</Card>
      ) : (
        <div className="space-y-8">
          {props.brands.map((brand) => {
            const brandAccounts = props.accounts.filter((a) => a.brandId === brand.id);
            const connected = brandAccounts.filter((a) => a.status !== "DISCONNECTED");
            const disconnected = brandAccounts.filter((a) => a.status === "DISCONNECTED");
            return (
              <section key={brand.id}>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: brand.primaryColor }} />
                    <h2 className="truncate text-[15px] font-semibold text-slate-900">{brand.name}</h2>
                    <span className="text-sm text-muted-foreground">
                      {connected.length} connected{disconnected.length ? ` · ${disconnected.length} disconnected` : ""}
                    </span>
                  </div>
                  {props.canConnect && (
                    <Button variant="ghost" size="sm" onClick={() => setConnectFor({ brandId: brand.id })}>
                      <Plug /> Connect
                    </Button>
                  )}
                </div>
                {brandAccounts.length === 0 ? (
                  <Card className="border-dashed p-6 text-center text-sm text-muted-foreground">No accounts connected for this brand yet.</Card>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
                    {[...connected, ...disconnected].map((a) => (
                      <AccountCard
                        key={a.id}
                        account={a}
                        canConnect={props.canConnect}
                        canTogglePublishing={props.canTogglePublishing}
                        onReconnect={() => setConnectFor({ brandId: a.brandId, account: a })}
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      <ConnectDialog
        open={connectFor !== null}
        onOpenChange={(o) => !o && setConnectFor(null)}
        brandId={connectFor?.brandId ?? null}
        reconnect={connectFor?.account}
        brands={props.allBrands}
        mode={props.mode}
        disabled={props.liveProblems.length > 0}
        scopes={props.scopes}
      />
    </div>
  );
}

function Stat({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      {icon}
      <div className="min-w-0">
        <div className="text-xl font-semibold tabular-nums tracking-tight">{value}</div>
        <div className="text-[13px] text-muted-foreground">{label}</div>
      </div>
    </Card>
  );
}

function tokenBadge(a: SocialAccountDto) {
  if (a.status === "DISCONNECTED") return <Badge variant="secondary">No token</Badge>;
  switch (a.tokenStatus) {
    case "EXPIRED":
      return (
        <Badge variant="danger">
          <XCircle /> Token expired
        </Badge>
      );
    case "EXPIRING":
      return (
        <Badge variant="warning">
          <Clock /> Expires in {Math.max(a.tokenDaysLeft ?? 0, 0)} day{a.tokenDaysLeft === 1 ? "" : "s"}
        </Badge>
      );
    case "MISSING":
      return <Badge variant="danger">Token missing</Badge>;
    default:
      return (
        <Badge variant="success">
          <CheckCircle2 /> {a.tokenDaysLeft === null ? "Token valid · no expiry" : `Token valid · ${a.tokenDaysLeft} days left`}
        </Badge>
      );
  }
}

function statusBadge(a: SocialAccountDto) {
  const map = {
    CONNECTED: { variant: "success", label: "Connected" },
    EXPIRED: { variant: "danger", label: "Reconnect needed" },
    ERROR: { variant: "danger", label: "Error" },
    DISCONNECTED: { variant: "secondary", label: "Disconnected" },
  } as const;
  const s = map[a.status];
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

function AccountCard({
  account: a,
  canConnect,
  canTogglePublishing,
  onReconnect,
}: {
  account: SocialAccountDto;
  canConnect: boolean;
  canTogglePublishing: boolean;
  onReconnect: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"check" | "publish" | "disconnect" | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const disconnected = a.status === "DISCONNECTED";

  async function run(kind: "check" | "publish" | "disconnect", fn: () => Promise<void>) {
    setBusy(kind);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className={cn("flex flex-col p-5", disconnected && "bg-slate-50/60", a.needsReconnect && !disconnected && "border-amber-200")}>
      <div className="flex items-start gap-3">
        <div className="relative shrink-0">
          {a.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- avatars come from Meta's CDN with expiring URLs
            <img src={a.avatarUrl} alt="" className="h-11 w-11 rounded-full object-cover" />
          ) : (
            <div className={cn("flex h-11 w-11 items-center justify-center rounded-full text-sm font-semibold", disconnected ? "bg-slate-200 text-slate-500" : "bg-slate-900 text-white")}>
              {initials(a.name.replace(/^@/, ""))}
            </div>
          )}
          <PlatformIcon platform={a.platform} withBg className="absolute -bottom-1 -right-1 h-5 w-5 rounded-md ring-2 ring-white [&_svg]:h-3 [&_svg]:w-3" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-slate-900">{a.name}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <span>{a.platform === "INSTAGRAM" ? "Instagram" : "Facebook Page"}</span>
            {a.username && a.platform === "FACEBOOK" && <span className="truncate">· @{a.username}</span>}
            <span className="inline-flex items-center gap-1">
              · <Users className="h-3 w-3" /> {formatCompact(a.followers)}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {statusBadge(a)}
        {tokenBadge(a)}
        {a.isMock && <SimulatedBadge label="Simulated" />}
      </div>

      {a.lastError && !disconnected && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{a.lastError}</p>}

      <div className="mt-3 text-xs text-muted-foreground" title={a.scopes.join(", ")}>
        {a.scopes.length} permission{a.scopes.length === 1 ? "" : "s"} granted
        {a.tokenCheckedAt ? ` · checked ${timeAgo(a.tokenCheckedAt)}` : ""}
      </div>

      <div className="mt-auto pt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-t pt-3">
          <label className="flex items-center gap-2 text-[13px] font-medium text-slate-700">
            <Switch
              label={`Use ${a.name} for publishing`}
              checked={a.publishEnabled}
              disabled={!canTogglePublishing || disconnected || busy === "publish"}
              onCheckedChange={(v) =>
                run("publish", async () => {
                  await apiFetch(`/api/v1/social-accounts/${a.id}`, { method: "PATCH", body: { publishEnabled: v } });
                  toast.success(v ? `${a.name} will be selected when publishing` : `${a.name} removed from publishing selection`);
                })
              }
            />
            Publishing
          </label>
          <div className="flex flex-wrap items-center gap-1">
            {!disconnected && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  run("check", async () => {
                    const r = await apiFetch<{ ok: boolean; message?: string }>(`/api/v1/social-accounts/${a.id}/check`, { method: "POST" });
                    if (r.ok) toast.success(`${a.name}: token is valid`);
                    else toast.warning(`${a.name}: ${r.message ?? "needs reconnecting"}`);
                  })
                }
              >
                {busy === "check" ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check
              </Button>
            )}
            {canConnect && (a.needsReconnect || disconnected) && (
              <Button variant={disconnected ? "outline" : "default"} size="sm" onClick={onReconnect} disabled={busy !== null}>
                <Plug /> Reconnect
              </Button>
            )}
            {canConnect && !disconnected && (
              <Button variant="ghost" size="sm" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => setConfirmOpen(true)} disabled={busy !== null}>
                <Unplug /> Disconnect
              </Button>
            )}
          </div>
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogTitle>Disconnect {a.name}?</DialogTitle>
          <DialogDescription>
            The stored access token is deleted and the account is removed from publishing. Past posts, conversations and leads are kept. You can reconnect at any
            time.
          </DialogDescription>
          {!a.isMock && (
            <p className="mt-3 text-sm text-muted-foreground">
              To remove this app&apos;s access on Meta&apos;s side as well, open Facebook Settings → Business integrations.
            </p>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy === "disconnect"}
              onClick={() =>
                run("disconnect", async () => {
                  await apiFetch(`/api/v1/social-accounts/${a.id}`, { method: "DELETE" });
                  toast.success(`${a.name} disconnected`);
                  setConfirmOpen(false);
                })
              }
            >
              {busy === "disconnect" && <Loader2 className="animate-spin" />} Disconnect
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function ConnectDialog({
  open,
  onOpenChange,
  brandId: initialBrandId,
  reconnect,
  brands,
  mode,
  disabled,
  scopes,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandId: string | null;
  reconnect?: SocialAccountDto;
  brands: { id: string; name: string }[];
  mode: "mock" | "live";
  disabled: boolean;
  scopes: { scope: string; description: string }[];
}) {
  const router = useRouter();
  const [brandId, setBrandId] = useState(initialBrandId ?? "");
  const [loading, setLoading] = useState(false);
  useEffect(() => setBrandId(initialBrandId ?? brands[0]?.id ?? ""), [initialBrandId, brands, open]);

  async function connect() {
    setLoading(true);
    try {
      const r = await apiFetch<
        { mode: "live"; redirectUrl: string } | { mode: "mock"; connected: SocialAccountDto[]; skipped: { name: string; reason: string }[] }
      >("/api/v1/meta/connect", { method: "POST", body: { brandId, accountId: reconnect?.id } });
      if (r.mode === "live") {
        window.location.assign(r.redirectUrl); // Meta's official consent dialog
        return;
      }
      toast.success(
        reconnect
          ? `${reconnect.name} reconnected with a new simulated token`
          : `Connected ${r.connected.map((a) => a.name).join(" and ")} (simulated)`,
      );
      for (const s of r.skipped) toast.warning(`${s.name}: ${s.reason}`);
      onOpenChange(false);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{reconnect ? `Reconnect ${reconnect.name}` : "Connect Instagram & Facebook"}</DialogTitle>
        <DialogDescription>
          {mode === "live"
            ? "You will continue on facebook.com, where you choose which Pages and Instagram accounts to share. This app never asks for your password."
            : "Mock mode creates a simulated Facebook Page and linked Instagram account for the brand. No real account is touched."}
        </DialogDescription>

        {!reconnect && (
          <div className="mt-5 space-y-2">
            <Label htmlFor="connect-brand">Connect to brand</Label>
            <NativeSelect id="connect-brand" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">Accounts belong to exactly one brand, so AI agents never mix brands.</p>
          </div>
        )}

        <div className="mt-5 rounded-xl border bg-slate-50 p-4">
          <div className="mb-2 text-[13px] font-medium text-slate-900">Permissions requested</div>
          <ul className="grid gap-1.5 text-[13px] text-slate-600 sm:grid-cols-2">
            {scopes.map((s) => (
              <li key={s.scope} className="flex items-start gap-1.5">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>{s.description}</span>
              </li>
            ))}
          </ul>
          {mode === "live" && (
            <p className="mt-3 text-xs text-muted-foreground">
              Instagram accounts must be Professional (Business or Creator) and linked to a Facebook Page you manage.
            </p>
          )}
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={connect} disabled={loading || disabled || !brandId}>
            {loading && <Loader2 className="animate-spin" />}
            {mode === "live" ? "Continue with Facebook" : reconnect ? "Renew simulated token" : "Connect simulated accounts"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
