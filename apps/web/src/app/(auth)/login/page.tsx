import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const allowRegistration = (process.env.ALLOW_REGISTRATION ?? "true").toLowerCase() !== "false";
  // Demo logins are shown in development, or on a hosted preview when SHOW_DEMO_LOGINS=true.
  const showDemo = process.env.NODE_ENV !== "production" || process.env.SHOW_DEMO_LOGINS === "true";
  // Only allow same-site relative redirects.
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
  return <LoginForm next={safeNext} allowRegistration={allowRegistration} showDemoHint={showDemo} />;
}
