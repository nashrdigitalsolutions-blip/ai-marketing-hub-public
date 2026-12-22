"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { Logo } from "@/components/layout/sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch } from "@/lib/client-api";

export function LoginForm({ next, allowRegistration, showDemoHint }: { next: string; allowRegistration: boolean; showDemoHint: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch("/api/v1/auth/login", { method: "POST", body: { email, password } });
      router.replace(next);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  }

  return (
    <div>
      <div className="mb-10 lg:hidden">
        <div className="inline-flex rounded-xl bg-navy-900 p-2 pr-4">
          <Logo />
        </div>
      </div>
      <h2 className="text-2xl font-semibold tracking-tight">Welcome back</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">Sign in to manage your brands and AI agents.</p>

      <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Work email</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <Button type="submit" className="h-11 w-full" disabled={loading || !email || !password}>
          {loading && <Loader2 className="animate-spin" />}
          Sign in
        </Button>
      </form>

      {allowRegistration && (
        <p className="mt-6 text-center text-sm text-muted-foreground">
          New here?{" "}
          <Link href="/register" className="font-medium text-primary hover:underline">
            Create a workspace
          </Link>
        </p>
      )}

      {showDemoHint && (
        <div className="mt-8 rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-4 text-[13px] text-amber-900">
          <div className="font-semibold">Development demo accounts</div>
          <p className="mt-1 leading-relaxed text-amber-800/90">
            Sign in as{" "}
            <button type="button" className="font-medium underline" onClick={() => setEmail("owner@demo.local")}>
              owner@demo.local
            </button>{" "}
            with the password printed when the demo data was seeded (<code className="rounded bg-amber-100 px-1">DEMO_PASSWORD</code>). All social, inbox and ads data is simulated.
          </p>
        </div>
      )}
    </div>
  );
}
