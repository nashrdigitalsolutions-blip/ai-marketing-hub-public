import Link from "next/link";
import { CheckCircle2, Construction, Database } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { getModuleStats } from "@/lib/module-stats";
import { findNavItem } from "@/lib/navigation";
import { getWorkspace } from "@/lib/workspace";

const PHASE_NAMES: Record<number, string> = {
  2: "Brand management & Meta connections",
  3: "Content Studio, calendar & publishing",
  4: "Unified inbox & AI support agent",
  5: "CRM, lead qualification & sales pipeline",
  6: "Comment automation & ads analytics",
  7: "Approvals, reporting & automation workflows",
};

/**
 * Shown for modules scheduled for later build phases. It is honest about
 * status and surfaces the live data that already exists for the module.
 */
export async function ModulePreview({ href }: { href: string }) {
  const item = findNavItem(href);
  if (!item) throw new Error(`Unknown module ${href}`);
  const session = await requireUser(item.permission);
  const ws = await getWorkspace(session.user.organizationId);
  const stats = await getModuleStats(href, session.user.organizationId, ws.selectedBrand?.id);

  return (
    <div>
      <PageHeader
        eyebrow={
          <Badge variant="info">
            <Construction /> Ships in Phase {item.phase}
          </Badge>
        }
        title={item.title}
        description={item.description}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map((s) => (
          <Card key={s.label} className="p-5">
            <div className="text-[13px] font-medium text-muted-foreground">{s.label}</div>
            <div className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight">{typeof s.value === "number" ? s.value.toLocaleString() : s.value}</div>
          </Card>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>What this module will do</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {item.features.map((f) => (
                <li key={f} className="flex gap-3 text-sm">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Build status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex gap-3">
              <Database className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <p className="text-muted-foreground">
                The database tables, relations and tenant isolation for this module are already live — the figures above are real
                queries{ws.selectedBrand ? ` for ${ws.selectedBrand.name}` : ""}.
              </p>
            </div>
            <div className="rounded-lg bg-secondary/60 p-3">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Phase {item.phase}</div>
              <div className="mt-0.5 font-medium">{PHASE_NAMES[item.phase]}</div>
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link href="/dashboard">Back to dashboard</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
