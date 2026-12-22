export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "privacy@example.com";

export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-6 py-12 text-sm leading-relaxed text-slate-700 [&_h2]:pt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-slate-900 [&_li]:ml-5 [&_li]:list-disc">
      <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
      <p className="text-slate-500">AI Marketing Hub, operated by Nashr Digital Solutions. Last updated 13 December 2026.</p>
      {children}
    </main>
  );
}
