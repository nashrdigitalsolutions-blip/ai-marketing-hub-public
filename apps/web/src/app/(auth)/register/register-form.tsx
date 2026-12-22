"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch, ClientApiError } from "@/lib/client-api";
import { cn } from "@/lib/utils";

const RULES = [
  { label: "10+ characters", test: (p: string) => p.length >= 10 },
  { label: "Uppercase letter", test: (p: string) => /[A-Z]/.test(p) },
  { label: "Lowercase letter", test: (p: string) => /[a-z]/.test(p) },
  { label: "Number", test: (p: string) => /[0-9]/.test(p) },
];

export function RegisterForm() {
  const router = useRouter();
  const [form, setForm] = useState({ organizationName: "", name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[] | undefined>>({});
  const [loading, setLoading] = useState(false);
  const passed = useMemo(() => RULES.map((r) => r.test(form.password)), [form.password]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setLoading(true);
    try {
      await apiFetch("/api/v1/auth/register", { method: "POST", body: form });
      router.replace("/dashboard");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ClientApiError && err.details) setFieldErrors(err.details);
      setLoading(false);
    }
  }

  const fe = (k: string) => fieldErrors[k]?.[0];

  return (
    <div>
      <h2 className="text-2xl font-semibold tracking-tight">Create your workspace</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">You&apos;ll be the owner. Invite your team afterwards.</p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="org">Agency or business name</Label>
          <Input id="org" required value={form.organizationName} onChange={set("organizationName")} placeholder="Acme Digital" />
          {fe("organizationName") && <p className="text-xs text-red-600">{fe("organizationName")}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="name">Your name</Label>
          <Input id="name" autoComplete="name" required value={form.name} onChange={set("name")} />
          {fe("name") && <p className="text-xs text-red-600">{fe("name")}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Work email</Label>
          <Input id="email" type="email" autoComplete="email" required value={form.email} onChange={set("email")} />
          {fe("email") && <p className="text-xs text-red-600">{fe("email")}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="new-password" required value={form.password} onChange={set("password")} />
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1">
            {RULES.map((r, i) => (
              <li key={r.label} className={cn("flex items-center gap-1.5 text-xs", passed[i] ? "text-emerald-600" : "text-muted-foreground")}>
                <Check className={cn("h-3 w-3", !passed[i] && "opacity-30")} /> {r.label}
              </li>
            ))}
          </ul>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <Button type="submit" className="h-11 w-full" disabled={loading || !passed.every(Boolean)}>
          {loading && <Loader2 className="animate-spin" />}
          Create workspace
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
