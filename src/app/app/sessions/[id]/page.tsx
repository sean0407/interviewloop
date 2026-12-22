import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { T } from "@/copy/zh";
import type { StoredReport } from "@/server/report";
import { AddToBank, DeleteSession, Feedback, PrintButton, ReportPoller } from "./SessionControls";

export const metadata = { title: "檢討報告" };

function fmtDur(s: number) {
  const m = Math.floor(s / 60);
  return m ? `${m} 分 ${s % 60} 秒` : `${s} 秒`;
}

export default async function SessionPage(props: PageProps<"/app/sessions/[id]">) {
  const { id } = await props.params;
  await requireProfile(`/app/sessions/${id}`);
  const supabase = await createClient();
  const { data: s } = await supabase.from("sessions").select("*").eq("id", id).maybeSingle();
  if (!s) notFound();
  const [{ data: job }, { data: segs }, { data: bankQs }] = await Promise.all([
    supabase.from("jobs").select("id,company,title").eq("id", s.job_id).single(),
    supabase.from("transcript_segments").select("seq,speaker,text").eq("session_id", id).order("seq"),
    supabase.from("questions").select("text").eq("job_id", s.job_id),
  ]);
  const inBank = new Set((bankQs ?? []).map((q) => q.text));
  const report = s.report as StoredReport | null;
  const generating = s.status === "ended" && (s.report_status === "generating" || s.report_status === "none");
  const ai = report?.ai ?? null;
  let recordingUrl: string | null = null;
  if (s.recording_path) {
    const { data } = await adminClient().storage.from("recordings").createSignedUrl(s.recording_path, 600);
    recordingUrl = data?.signedUrl ?? null;
  }
  const dur = s.billable_seconds ?? 0;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10 print:py-0" data-testid="session-report" data-kind={s.kind}>
      <ReportPoller active={generating} />
      <nav className="text-sm text-muted print:hidden">
        <Link href={`/app/jobs/${s.job_id}`} className="hover:underline">
          ← {job?.company}・{job?.title}
        </Link>
      </nav>
      <header className="mt-4 flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-6">
        <div>
          <span className={`stamp ${s.kind === "live" ? "text-pine" : "text-brass"}`} data-testid="session-kind">
            {T.sessionKind[s.kind]}
          </span>
          <h1 className="serif mt-3 text-3xl font-bold">檢討報告</h1>
          <p className="mt-1 text-sm text-muted">
            {new Date(s.started_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}・{fmtDur(dur)}・{T.language[s.language]}
            {s.kind === "mock" && s.config?.type ? `・${T.mockType[s.config.type as string] ?? ""}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <PrintButton />
          <DeleteSession sessionId={id} />
        </div>
      </header>

      {s.status === "active" && (
        <p className="mt-8 rounded border border-brass/40 bg-brass/5 p-4">
          這場還在進行中。<Link href={`/app/jobs/${s.job_id}/${s.kind === "live" ? "live" : "mock"}`} className="underline">回到場次</Link>
        </p>
      )}
      {generating && (
        <p className="mt-8 rounded border border-rule p-4 text-ink-2" data-testid="report-generating">
          報告產生中，通常在 60 秒內完成，這一頁會自動更新。
        </p>
      )}
      {s.report_status === "error" && <p className="mt-8 rounded border border-rust/40 p-4 text-rust">報告產生失敗。逐字稿已保存，請稍後重新整理，或回報問題。</p>}

      {report && (
        <div className="mt-8 space-y-12" data-testid="report-ready">
          {report.limited && (
            <p className="rounded border border-brass/40 bg-brass/5 p-4" data-testid="report-limited">
              你目前方案的完整檢討報告次數已用完，這份報告只列出被問到的題目與表達數據，沒有評分與示範回答。
              <Link href="/pricing?reason=full_report" className="ml-1 underline">查看方案</Link>
            </p>
          )}
          {report.empty && <p className="rounded border border-rule p-4 text-ink-2">這場沒有收到你的回答（麥克風未使用或沒有說話），所以沒有評分；下面仍列出被問到的題目與表達數據。</p>}

          {ai && (
            <section aria-labelledby="dims-h">
              <div className="flex items-end justify-between">
                <h2 id="dims-h" className="serif text-2xl font-bold">整體表現</h2>
                <p className="serif text-5xl font-bold text-ink" data-testid="overall">
                  {ai.overall}
                  <span className="text-xl text-muted">／5</span>
                </p>
              </div>
              <ul className="mt-6 grid gap-4 md:grid-cols-5" data-testid="dimensions">
                {(Object.keys(T.dims) as (keyof typeof ai.dimensions)[]).map((k) => (
                  <li key={k} className="panel p-4" data-testid={`dim-${k}`}>
                    <p className="text-sm text-muted">{T.dims[k]}</p>
                    <p className="serif mt-1 text-3xl font-bold">{ai.dimensions[k].score}</p>
                    <p className="mt-2 text-sm leading-6 text-ink-2">{ai.dimensions[k].reason}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {ai && ai.perQuestion.length > 0 && (
            <section aria-labelledby="pq-h">
              <h2 id="pq-h" className="serif text-2xl font-bold">逐題回饋</h2>
              <ol className="mt-6 space-y-6">
                {ai.perQuestion.map((q, i) => (
                  <li key={i} className="panel p-5" data-testid="per-question">
                    <p className="font-semibold leading-7">
                      {i + 1}. {q.question}
                    </p>
                    {q.testing && <p className="mt-1 text-sm text-muted">這題在考：{q.testing}</p>}
                    {q.quote && (
                      <blockquote className="mt-4 border-l-4 border-brass bg-paper-2 px-4 py-2 text-ink-2" data-testid="quote">
                        你說：「{q.quote}」
                      </blockquote>
                    )}
                    <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
                      <div>
                        <dt className="label">講到了</dt>
                        <dd className="leading-6">{q.covered || "—"}</dd>
                      </div>
                      <div>
                        <dt className="label">漏掉了</dt>
                        <dd className="leading-6">{q.missed || "—"}</dd>
                      </div>
                    </dl>
                    {q.rewrite && (
                      <div className="mt-4">
                        <p className="label">可以這樣改（只用你的真實經歷）</p>
                        <p className="whitespace-pre-wrap leading-7">{q.rewrite}</p>
                      </div>
                    )}
                    <Link href={`/app/jobs/${s.job_id}/mock?retry=${encodeURIComponent(q.question)}`} className="mt-4 inline-block text-sm text-brass underline-offset-4 hover:underline print:hidden" data-testid="retrain">
                      重練這題 →
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {ai && ai.nextSteps.length > 0 && (
            <section aria-labelledby="ns-h">
              <h2 id="ns-h" className="serif text-2xl font-bold">下一步</h2>
              <ol className="mt-6 grid gap-4 md:grid-cols-3" data-testid="next-steps">
                {ai.nextSteps.map((n, i) => (
                  <li key={i} className="panel p-5" data-testid="next-step">
                    <p className="serif text-3xl font-bold text-brass">{i + 1}</p>
                    <p className="mt-2 font-semibold">{n.title}</p>
                    <p className="mt-2 text-sm leading-6 text-ink-2">{n.detail}</p>
                    {n.retryQuestion && (
                      <Link href={`/app/jobs/${s.job_id}/mock?retry=${encodeURIComponent(n.retryQuestion)}`} className="mt-3 inline-block text-sm text-brass underline-offset-4 hover:underline print:hidden">
                        重練：{n.retryQuestion}
                      </Link>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}

          {ai && ai.englishIssues.length > 0 && (
            <section>
              <h2 className="serif text-2xl font-bold">英文用語</h2>
              <ul className="mt-4 list-disc space-y-1 pl-5">
                {ai.englishIssues.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="ex-h">
            <h2 id="ex-h" className="serif text-2xl font-bold">表達數據</h2>
            <dl className="mt-4 grid gap-4 text-sm md:grid-cols-3" data-testid="expression">
              <div className="panel p-4">
                <dt className="text-muted">語速</dt>
                <dd className="serif mt-1 text-2xl font-bold">
                  {report.stats.unitsPerMinute} <span className="text-sm">{report.stats.unitLabel}／分</span>
                </dd>
              </div>
              <div className="panel p-4">
                <dt className="text-muted">贅詞</dt>
                <dd className="serif mt-1 text-2xl font-bold">{report.stats.fillerCount} 次</dd>
                {report.stats.fillers.length > 0 && <dd className="mt-1 text-xs text-muted">{report.stats.fillers.map((f) => `${f.word}×${f.count}`).join("、")}</dd>}
              </div>
              <div className="panel p-4">
                <dt className="text-muted">最長停頓</dt>
                <dd className="serif mt-1 text-2xl font-bold">{report.stats.longestPauseSec} 秒</dd>
              </div>
            </dl>
          </section>

          {report.live && (
            <section aria-labelledby="asked-h">
              <h2 id="asked-h" className="serif text-2xl font-bold">這場被問到的題目</h2>
              <p className="mt-1 text-sm text-muted">
                命中定稿答案 {report.live.finalizedHits} 題・當場生成 {report.live.generated} 題
                {report.live.latencyP50 != null && `・提示第一行延遲中位數 ${(report.live.latencyP50 / 1000).toFixed(1)} 秒、第 95 百分位 ${((report.live.latencyP95 ?? 0) / 1000).toFixed(1)} 秒`}
              </p>
              <ol className="mt-4 divide-y divide-rule border-y border-rule" data-testid="asked-list">
                {report.live.asked.map((a, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid="asked">
                    <span className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
                      <span className={`stamp src-${a.source} !text-xs`}>{T.source[a.source]}</span>
                      <span>{a.question}</span>
                    </span>
                    <AddToBank sessionId={id} question={a.question} done={!!a.questionId || inBank.has(a.question.trim())} />
                  </li>
                ))}
                {report.live.asked.length === 0 && <li className="py-3 text-muted">這場沒有產生提示卡。</li>}
              </ol>
              <div className="mt-4 print:hidden">
                <Feedback sessionId={id} value={s.feedback_helpful} />
              </div>
            </section>
          )}
        </div>
      )}

      {recordingUrl && (
        <section className="mt-12 print:hidden">
          <h2 className="serif text-2xl font-bold">你的錄音</h2>
          <p className="mt-1 text-sm text-muted">只有你自己的聲音。保存到 {s.recording_expires_at ? new Date(s.recording_expires_at).toLocaleDateString("zh-TW") : ""}，之後自動刪除。</p>
          <audio controls src={recordingUrl} className="mt-3 w-full" data-testid="recording" />
        </section>
      )}

      <section className="mt-12" aria-labelledby="tr-h">
        <details open={!report}>
          <summary className="serif cursor-pointer text-2xl font-bold" id="tr-h">
            逐字稿
          </summary>
          <ol className="mt-4 space-y-2 text-sm leading-7" data-testid="report-transcript">
            {(segs ?? []).map((g) => (
              <li key={g.seq} className="flex gap-3">
                <span className={`w-12 shrink-0 font-bold ${g.speaker === "other" ? "text-ink" : "text-muted"}`}>{g.speaker === "other" ? (s.kind === "mock" ? "面試官" : "對方") : "我"}</span>
                <span>{g.text}</span>
              </li>
            ))}
            {(segs ?? []).length === 0 && <li className="text-muted">沒有逐字稿。</li>}
          </ol>
        </details>
      </section>
      <p className="mt-10 text-xs text-muted">分數由 AI 依評分表給出，僅供練習參考。</p>
    </main>
  );
}
