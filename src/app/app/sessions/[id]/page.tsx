import { bareQuestion } from "@/core/bare-question";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { T } from "@/copy/zh";
import type { StoredReport } from "@/server/report";
import { AddToBank, DeleteSession, Feedback, PrintButton, ReportPoller } from "./SessionControls";

export const metadata = { title: "報告" };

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

  const jobName = `${job?.company ?? ""} ${job?.title ?? ""}`.trim();
  const retryHref = (q: string) => `/app/jobs/${s.job_id}/mock?retry=${encodeURIComponent(bareQuestion(q))}`;
  // 每一題自己就有「重練這題」；下一步只在題目不重複時才附連結
  const retried = new Set<string>();

  return (
    <main id="main" className="page print:py-0" data-testid="session-report" data-kind={s.kind}>
      <ReportPoller active={generating} />
      <Link href={`/app/jobs/${s.job_id}`} className="link print:hidden">
        {jobName}
      </Link>
      <h1 className="title mt-2">
        <span data-testid="session-kind">{T.sessionKind[s.kind]}</span>報告
      </h1>
      <p className="mt-2 text-muted">
        {new Date(s.started_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "long", timeStyle: "short" })}，{fmtDur(dur)}，{T.language[s.language]}
        {s.kind === "mock" && s.config?.type ? `，${T.mockType[s.config.type as string] ?? ""}` : ""}
      </p>

      {s.status === "active" && (
        <p className="note mt-8">
          這場還在進行。<Link href={`/app/jobs/${s.job_id}/${s.kind === "live" ? "live" : "mock"}`} className="underline underline-offset-4">回到這一場</Link>
        </p>
      )}
      {generating && (
        <div className="mt-10" data-testid="report-generating" role="status">
          <p className="title">正在整理報告…</p>
          <p className="mt-2">通常 60 秒內完成，好了會自動顯示。</p>
        </div>
      )}
      {s.report_status === "error" && <p className="note note-bad mt-8" role="alert">報告沒有產生成功，逐字稿還在。請過幾分鐘再打開這一頁。</p>}

      {report && (
        <div className="mt-10 space-y-14" data-testid="report-ready">
          {report.limited && (
            <p className="note" data-testid="report-limited">
              完整報告的次數用完了，這份只有被問到的題目和說話數據。
              <Link href="/pricing?reason=full_report" className="ml-1 underline underline-offset-4">怎麼增加次數</Link>
            </p>
          )}
          {report.empty && <p className="note">這場沒有收到你的回答，所以沒有評分。</p>}

          {ai && (
            <section aria-labelledby="dims-h" className="grid gap-x-12 gap-y-6 md:grid-cols-[auto_1fr]">
              <div>
                <h2 id="dims-h" className="font-bold">整體</h2>
                <p className="days" data-testid="overall">
                  {ai.overall}
                  <span className="text-2xl">／5</span>
                </p>
              </div>
              {/* 點一項看原因 */}
              <ul className="self-center" data-testid="dimensions">
                {(Object.keys(T.dims) as (keyof typeof ai.dimensions)[]).map((k) => (
                  <li key={k} data-testid={`dim-${k}`}>
                    <details className="group rule">
                      <summary className="flex min-h-14 items-center gap-4 font-bold">
                        <span className="w-24 shrink-0 sm:w-28">{T.dims[k]}</span>
                        <span className="meter min-w-0 flex-1" aria-hidden>
                          <span style={{ transform: `scaleX(${ai.dimensions[k].score / 5})` }} />
                        </span>
                        <span className="display w-6 text-right text-xl">{ai.dimensions[k].score}</span>
                        <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45 print:hidden">＋</span>
                      </summary>
                      <p className="max-w-2xl pb-4">{ai.dimensions[k].reason}</p>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {ai && ai.nextSteps.length > 0 && (
            <section aria-labelledby="ns-h">
              <h2 id="ns-h" className="title">先改這幾件事</h2>
              <ol className="mt-5" data-testid="next-steps">
                {ai.nextSteps.map((n, i) => {
                  const retry = bareQuestion(n.retryQuestion);
                  const show = retry && !retried.has(retry);
                  if (retry) retried.add(retry);
                  return (
                    <li key={i} className="rule grid gap-x-10 gap-y-2 py-5 md:grid-cols-[1fr_auto] md:items-center" data-testid="next-step">
                      <div>
                        <p className="text-xl font-bold">{n.title}</p>
                        <p className="mt-1">{n.detail}</p>
                      </div>
                      {show && (
                        <Link href={retryHref(n.retryQuestion)} className="btn btn-line justify-self-start print:hidden">
                          用這題練習
                          <span className="sr-only">：{retry}</span>
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {ai && ai.perQuestion.length > 0 && (
            <section aria-labelledby="pq-h">
              <h2 id="pq-h" className="title">每一題</h2>
              <ol className="mt-5">
                {ai.perQuestion.map((q, i) => (
                  <li key={i} data-testid="per-question">
                    <details className="group rule" open={i === 0}>
                      <summary className="flex min-h-16 items-center gap-4 py-3 text-lg font-bold">
                        <span className="min-w-0 flex-1">{bareQuestion(q.question)}</span>
                        <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45">＋</span>
                      </summary>
                      <div className="grid gap-x-12 gap-y-5 pb-8 md:grid-cols-2">
                        <div className="space-y-4">
                          {q.quote && (
                            <div>
                              <p className="label">你說</p>
                              <blockquote className="text-lg leading-8" data-testid="quote">「{q.quote}」</blockquote>
                            </div>
                          )}
                          {q.missed && (
                            <div>
                              <p className="label">少了</p>
                              <p>{q.missed}</p>
                            </div>
                          )}
                          {q.covered && (
                            <div>
                              <p className="label">講到了</p>
                              <p>{q.covered}</p>
                            </div>
                          )}
                          {q.testing && (
                            <div>
                              <p className="label">這題在考</p>
                              <p>{q.testing}</p>
                            </div>
                          )}
                        </div>
                        <div>
                          {q.rewrite && (
                            <div className="panel p-5">
                              <p className="label">可以改成</p>
                              <p className="whitespace-pre-wrap text-lg leading-8">{q.rewrite}</p>
                            </div>
                          )}
                          <Link href={retryHref(q.question)} className="btn mt-4 print:hidden" data-testid="retrain">
                            重練這題
                          </Link>
                        </div>
                      </div>
                    </details>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {ai && ai.englishIssues.length > 0 && (
            <section>
              <h2 className="title">英文用語</h2>
              <ul className="mt-4 list-disc space-y-1 pl-5 text-lg">
                {ai.englishIssues.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </section>
          )}

          {report.live && (
            <section aria-labelledby="asked-h">
              <h2 id="asked-h" className="title">被問到的題目</h2>
              {report.live.asked.length > 0 && (
                <p className="mt-2">
                  {report.live.finalizedHits} 題用了你的定稿答案，{report.live.generated} 題現場產生。
                </p>
              )}
              <ol className="mt-4" data-testid="asked-list">
                {report.live.asked.map((a, i) => (
                  <li key={i} className="rule flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4" data-testid="asked">
                    <span className="min-w-0 flex-1 basis-60">
                      <span className="block text-lg font-bold">{a.question}</span>
                      <span className="text-muted">{T.source[a.source]}</span>
                    </span>
                    <AddToBank sessionId={id} question={a.question} done={!!a.questionId || inBank.has(a.question.trim())} />
                  </li>
                ))}
                {report.live.asked.length === 0 && <li className="rule py-4">這場沒有出現提示。</li>}
              </ol>
              <div className="mt-5 print:hidden">
                <Feedback sessionId={id} value={s.feedback_helpful} />
              </div>
            </section>
          )}

          {!report.empty && (
            <section aria-labelledby="ex-h">
              <h2 id="ex-h" className="title">說話的樣子</h2>
              <dl className="mt-5 flex flex-wrap gap-x-14 gap-y-5" data-testid="expression">
                <div>
                  <dt>語速</dt>
                  <dd className="display text-3xl">
                    {report.stats.unitsPerMinute} <span className="text-base">{report.stats.unitLabel}／分</span>
                  </dd>
                </div>
                <div>
                  <dt>贅詞</dt>
                  <dd className="display text-3xl">
                    {report.stats.fillerCount} <span className="text-base">次</span>
                  </dd>
                  {report.stats.fillers.length > 0 && <dd className="text-muted">{report.stats.fillers.map((f) => `${f.word} ${f.count} 次`).join("、")}</dd>}
                </div>
                <div>
                  <dt>最長停頓</dt>
                  <dd className="display text-3xl">
                    {report.stats.longestPauseSec} <span className="text-base">秒</span>
                  </dd>
                </div>
              </dl>
            </section>
          )}
        </div>
      )}

      {recordingUrl && (
        <section className="mt-14 print:hidden">
          <h2 className="title">你的錄音</h2>
          <audio controls src={recordingUrl} className="mt-4 w-full max-w-2xl" data-testid="recording" />
          {s.recording_expires_at && <p className="mt-2 text-muted">{new Date(s.recording_expires_at).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei" })}自動刪除。</p>}
        </section>
      )}

      <details open={!report} className="group rule mt-14">
        <summary className="flex min-h-16 items-center gap-4 text-lg font-bold">
          <span className="flex-1">逐字稿</span>
          <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45">＋</span>
        </summary>
        <ol className="max-w-3xl space-y-3 pb-6" data-testid="report-transcript">
          {(segs ?? []).map((g) => (
            <li key={g.seq} className="flex gap-4">
              <b className="w-14 shrink-0">{g.speaker === "other" ? (s.kind === "mock" ? "面試官" : "對方") : "你"}</b>
              <span className="min-w-0">{g.text}</span>
            </li>
          ))}
          {(segs ?? []).length === 0 && <li>沒有逐字稿。</li>}
        </ol>
      </details>
      <div className="rule flex flex-wrap items-center gap-3 pt-6 print:hidden">
        <PrintButton />
        <DeleteSession sessionId={id} />
      </div>
      {ai && <p className="mt-6 text-sm text-muted">分數由 AI 給出，只供練習參考。</p>}
    </main>
  );
}
