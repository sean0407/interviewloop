import { PublicFooter, PublicHeader } from "./Brand";
import { T } from "@/copy/zh";

export function LegalPage({ title, folio, updated, children, testid }: { title: string; folio: string; updated: string; children: React.ReactNode; testid: string }) {
  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-3xl px-6 py-12" data-testid={testid}>
        <p className="folio">{folio}</p>
        <h1 className="serif mt-2 text-4xl font-bold">{title}</h1>
        <p className="mt-2 text-sm text-muted">最後更新：{updated}</p>
        <p className="mt-6 rounded border border-brass/50 bg-brass/10 p-4 font-semibold text-ink" role="note" data-testid="not-lawyer-reviewed">
          {T.notLawyerReviewed}
        </p>
        <div className="legal mt-8 space-y-8 text-base leading-8 text-ink-2 [&_h2]:serif [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:text-ink [&_li]:ml-5 [&_li]:list-disc">{children}</div>
      </main>
      <PublicFooter />
    </>
  );
}
