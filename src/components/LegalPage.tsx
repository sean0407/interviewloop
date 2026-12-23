import { PublicFooter, PublicHeader } from "./Brand";
import { T } from "@/copy/zh";

export function LegalPage({ title, updated, children, testid }: { title: string; updated: string; children: React.ReactNode; testid: string }) {
  return (
    <>
      <PublicHeader />
      <main id="main" className="page" data-testid={testid}>
        <h1 className="title">{title}</h1>
        <p className="mt-2 text-muted">最後更新：{updated}</p>
        <p className="note mt-6 max-w-3xl font-bold" role="note" data-testid="not-lawyer-reviewed">
          {T.notLawyerReviewed}
        </p>
        <div className="prose mt-10 max-w-3xl">{children}</div>
      </main>
      <PublicFooter />
    </>
  );
}
