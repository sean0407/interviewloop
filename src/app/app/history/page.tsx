import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/copy/zh";
import type { StoredReport } from "@/server/report";

export const metadata = { title: "歷史紀錄" };

export default async function HistoryPage(props: PageProps<"/app/history">) {
  await requireProfile("/app/history");
  const sp = await props.searchParams;
  const kind = sp.kind === "mock" || sp.kind === "live" ? sp.kind : null;
  const supabase = await createClient();
  let q = supabase.from("sessions").select("id,kind,mode,status,started_at,billable_seconds,report,report_status,config,job_id,jobs(company,title)").order("started_at", { ascending: false }).limit(200);
  if (kind) q = q.eq("kind", kind);
  const { data: rows } = await q;
  const tabs: [string | null, string][] = [
    [null, "全部"],
    ["mock", "模擬面試"],
    ["live", "正式面試"],
  ];
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="folio">History</p>
      <h1 className="serif mt-1 text-3xl font-bold">歷史紀錄</h1>
      <nav className="mt-6 flex gap-2 text-sm" aria-label="篩選">
        {tabs.map(([k, label]) => (
          <Link key={label} href={k ? `/app/history?kind=${k}` : "/app/history"} className={`rounded-full border px-3 py-1 ${kind === k ? "border-ink bg-ink text-chalk" : "border-rule"}`} aria-current={kind === k ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <ol className="mt-6 divide-y divide-rule border-y border-rule" data-testid="history-list">
        {(rows ?? []).map((s) => {
          const job = (Array.isArray(s.jobs) ? s.jobs[0] : s.jobs) as { company: string; title: string } | null;
          const report = s.report as StoredReport | null;
          const score = report?.ai?.overall;
          const retry = (s.config as { singleQuestion?: string } | null)?.singleQuestion;
          return (
            <li key={s.id} data-testid="history-row" data-kind={s.kind}>
              <Link href={`/app/sessions/${s.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4 hover:bg-paper-2">
                <span className={`stamp ${s.kind === "live" ? "text-pine" : "text-brass"}`} data-testid="history-kind">
                  {T.sessionKind[s.kind]}
                </span>
                <span className="order-last min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0">
                  <span className="block font-semibold">
                    {job?.company}・{job?.title}
                  </span>
                  <span className="text-sm text-muted">
                    {new Date(s.started_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}・{Math.max(1, Math.round((s.billable_seconds ?? 0) / 60))} 分鐘
                    {s.kind === "mock" && (s.config as { type?: string })?.type ? `・${T.mockType[(s.config as { type: string }).type] ?? ""}` : ""}
                    {s.mode === "voice" ? "・語音" : ""}
                    {retry ? `・重練：${retry}` : ""}
                    {s.status === "active" ? "・進行中" : ""}
                  </span>
                </span>
                <span className="serif ml-auto text-2xl font-bold">{score ? `${score}／5` : s.report_status === "generating" ? "…" : "—"}</span>
              </Link>
            </li>
          );
        })}
        {(rows ?? []).length === 0 && <li className="py-6 text-muted">還沒有任何場次。</li>}
      </ol>
    </main>
  );
}
