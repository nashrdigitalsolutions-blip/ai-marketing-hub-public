import { redirect } from "next/navigation";
import { BarChart3, Bot, CheckCheck, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/layout/sidebar";
import { getSession } from "@/lib/auth/session";

const HIGHLIGHTS = [
  { icon: Bot, title: "Local AI agents", text: "Content, support, sales and ads agents powered by Ollama — no paid API keys." },
  { icon: CheckCheck, title: "Human-in-the-loop", text: "Financial and sensitive actions always wait for your approval." },
  { icon: BarChart3, title: "Every brand, one view", text: "Manage 5–10 Instagram and Facebook accounts from a single dashboard." },
  { icon: ShieldCheck, title: "Official APIs only", text: "Meta OAuth and Graph API. No passwords, no scraping." },
];

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await getSession()) redirect("/dashboard");

  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="relative hidden overflow-hidden bg-navy-900 lg:block">
        <div className="absolute -left-24 -top-24 h-96 w-96 rounded-full bg-indigo-600/30 blur-3xl" />
        <div className="absolute -bottom-32 right-0 h-[28rem] w-[28rem] rounded-full bg-cyan-500/15 blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage: "linear-gradient(rgba(255,255,255,.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.6) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
          }}
        />
        <div className="relative flex h-full flex-col justify-between p-12 xl:p-16">
          <Logo />
          <div className="max-w-md">
            <h1 className="text-balance text-[34px] font-semibold leading-[1.15] tracking-tight text-white">
              Your AI marketing team for every brand you run.
            </h1>
            <p className="mt-4 text-[15px] leading-relaxed text-slate-400">
              Plan, create, publish, reply and sell across Instagram and Facebook — with AI that stays grounded in your real
              products and policies.
            </p>
            <ul className="mt-10 space-y-5">
              {HIGHLIGHTS.map((h) => (
                <li key={h.title} className="flex gap-3.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] ring-1 ring-inset ring-white/10">
                    <h.icon className="h-[18px] w-[18px] text-indigo-300" />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-slate-100">{h.title}</span>
                    <span className="block text-[13px] leading-relaxed text-slate-400">{h.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-slate-500">Zero-budget · Self-hosted · Open-source stack</p>
        </div>
      </div>
      <div className="flex items-center justify-center bg-white px-6 py-12">
        <div className="w-full max-w-[400px] animate-fade-in-up">{children}</div>
      </div>
    </div>
  );
}
