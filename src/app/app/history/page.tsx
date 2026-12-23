import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/copy/zh";
import type { StoredReport } from "@/server/report";

export const metadata = { title: "紀錄" };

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
    <main id="main" className="page">
      <h1 className="title">紀錄</h1>
      <nav className="mt-6 flex flex-wrap gap-2" aria-label="篩選">
        {tabs.map(([k, label]) => (
          <Link key={label} href={k ? `/app/history?kind=${k}` : "/app/history"} className="choice" aria-current={kind === k ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <ol className="mt-8" data-testid="history-list">
        {(rows ?? []).map((s) => {
          const job = (Array.isArray(s.jobs) ? s.jobs[0] : s.jobs) as { company: string; title: string } | null;
          const report = s.report as StoredReport | null;
          const score = report?.ai?.overall;
          const cfg = s.config as { singleQuestion?: string; type?: string } | null;
          const about = [
            new Date(s.started_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }),
            `${Math.max(1, Math.round((s.billable_seconds ?? 0) / 60))} 分鐘`,
            s.kind === "mock" && cfg?.type ? T.mockType[cfg.type] : "",
            s.mode === "voice" ? "語音" : "",
            s.status === "active" ? "進行中" : "",
          ].filter(Boolean);
          return (
            <li key={s.id} data-testid="history-row" data-kind={s.kind}>
              <Link href={`/app/sessions/${s.id}`} className="line">
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-bold">
                    {job?.company}　{job?.title}
                  </span>
                  <span className="text-muted">
                    <span data-testid="history-kind">{T.sessionKind[s.kind]}</span>，{about.join("，")}
                  </span>
                  {cfg?.singleQuestion && <span className="line-clamp-2 text-muted">重練：{cfg.singleQuestion}</span>}
                </span>
                {score != null ? (
                  <span className="display shrink-0 text-3xl">
                    {score}
                    <span className="text-base">／5</span>
                  </span>
                ) : (
                  s.report_status === "generating" && <span className="shrink-0 text-muted">整理中</span>
                )}
              </Link>
            </li>
          );
        })}
        {(rows ?? []).length === 0 && (
          <li className="rule pt-6">
            <p className="text-lg">{kind === "live" ? "還沒有正式面試的紀錄。" : "練習或面試過的場次會出現在這裡。"}</p>
            <Link href="/app" className="btn mt-4">選一個職缺開始</Link>
          </li>
        )}
      </ol>
    </main>
  );
}
