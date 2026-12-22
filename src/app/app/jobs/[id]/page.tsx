import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { T } from "@/copy/zh";
import type { Fit, JdParsed, ResumeParsed } from "@/core/ai/schemas";
import { BankSection, type QuestionView } from "./BankSection";
import { DeleteJobButton, GenerateBankButton, ResumeEditor } from "./JobControls";
import { daysUntil } from "@/core/dates";

export const metadata = { title: "目標職缺" };

export default async function JobPage(props: PageProps<"/app/jobs/[id]">) {
  const { id } = await props.params;
  const { profile } = await requireProfile(`/app/jobs/${id}`);
  const supabase = await createClient();
  const { data: job } = await supabase.from("jobs").select("*").eq("id", id).maybeSingle();
  if (!job) notFound();
  const [{ data: resume }, { data: questions }, { data: sessions }, plans] = await Promise.all([
    job.resume_id ? supabase.from("resumes").select("id,name,text,parsed").eq("id", job.resume_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("questions").select("id,category,text,why,key_points,pitfalls,missing_facts,confidence,status,origin,sort").eq("job_id", id).order("sort"),
    supabase.from("sessions").select("id,kind,mode,status,started_at,billable_seconds,report,report_status").eq("job_id", id).order("started_at", { ascending: false }),
    loadPlans(adminClient()),
  ]);
  const plan = plans[profile.plan_id] ?? plans.free;
  const fit = job.fit as Fit | null;
  const jd = job.jd_parsed as JdParsed | null;
  const parsed = resume?.parsed as ResumeParsed | null;
  // 免費方案只顯示前幾題的完整擬答：使用者不能直接讀擬答欄位，這裡由伺服器依方案只取允許的題目
  const limit = plan.draft_limit;
  const allowedIds = (questions ?? []).slice(0, limit ?? undefined).map((q) => q.id);
  const { data: drafts } = allowedIds.length ? await adminClient().from("questions").select("id,draft").in("id", allowedIds).eq("user_id", profile.id) : { data: [] as { id: string; draft: string }[] };
  const draftOf = new Map((drafts ?? []).map((d) => [d.id, d.draft as string]));
  const qviews: QuestionView[] = (questions ?? []).map((q, i) => ({
    id: q.id,
    category: q.category,
    text: q.text,
    why: q.why,
    keyPoints: q.key_points ?? [],
    draft: limit != null && i >= limit ? null : (draftOf.get(q.id) ?? ""),
    pitfalls: q.pitfalls ?? [],
    missingFacts: q.missing_facts ?? [],
    confidence: q.confidence,
    status: q.status,
    origin: q.origin,
  }));
  const scored = (sessions ?? []).filter((s) => s.report?.ai?.overall).reverse();
  const weak = new Map<string, number>();
  for (const s of sessions ?? []) for (const n of s.report?.ai?.nextSteps ?? []) weak.set(n.title, (weak.get(n.title) ?? 0) + 1);
  const days = job.interview_date ? daysUntil(job.interview_date) : null;

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <Link href="/app" className="text-sm text-muted hover:text-ink">← 目標職缺</Link>
      <header className="mt-6 flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="folio">{T.categoryShort[job.category]} · {T.language[job.language]}面試</p>
          <h1 className="serif mt-1 text-3xl font-bold md:text-4xl">
            {job.company}
            <span className="text-brass">・</span>
            {job.title}
          </h1>
          {days != null && <p className="mt-2 text-ink-2">{days > 0 ? `距離面試還有 ${days} 天` : days === 0 ? "今天面試，加油" : "面試日已過"}</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href={`/app/jobs/${id}/mock`} className="btn btn-ghost" data-testid="start-mock">模擬面試</Link>
          <Link href={`/app/jobs/${id}/live`} className="btn btn-primary" data-testid="start-live">開始即時協助</Link>
        </div>
      </header>

      <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_340px]">
        <div className="space-y-8">
          <section className="panel p-6" aria-labelledby="fit-h" data-testid="fit-summary">
            <p className="folio">Fit</p>
            <h2 id="fit-h" className="serif text-xl font-bold">契合度摘要</h2>
            {fit ? (
              <>
                <p className="mt-2 text-lg">{fit.summary}</p>
                <div className="mt-5 grid gap-6 md:grid-cols-2">
                  <div>
                    <h3 className="label text-pine">對得上的條件</h3>
                    <ul className="space-y-2 text-sm">
                      {fit.matched.map((m, i) => (
                        <li key={i} className="border-l-2 border-pine/60 pl-3">
                          <p className="font-semibold">{m.requirement}</p>
                          <p className="text-ink-2">{m.evidence}</p>
                        </li>
                      ))}
                      {fit.matched.length === 0 && <li className="text-muted">沒有明顯對得上的條件</li>}
                    </ul>
                  </div>
                  <div>
                    <h3 className="label text-rust">缺口</h3>
                    <ul className="space-y-2 text-sm">
                      {fit.gaps.map((g, i) => (
                        <li key={i} className="border-l-2 border-rust/50 pl-3">{g}</li>
                      ))}
                      {fit.gaps.length === 0 && <li className="text-muted">沒有明顯缺口</li>}
                    </ul>
                  </div>
                </div>
                <h3 className="label mt-6">面試中最可能被追問的點</h3>
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  {fit.likelyProbes.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ol>
              </>
            ) : (
              <p className="mt-2 text-muted">尚未產生（需要履歷與職缺描述）。</p>
            )}
          </section>

          <BankSection jobId={id} questions={qviews} draftLimit={limit} bankStatus={job.bank_status}>
            <GenerateBankButton jobId={id} hasBank={(questions ?? []).length > 0} />
          </BankSection>
        </div>

        <aside className="space-y-6">
          <section className="panel p-5" data-testid="resume-parsed">
            <p className="folio">Resume</p>
            <h2 className="serif text-lg font-bold">履歷解析</h2>
            {parsed ? (
              <div className="mt-3 space-y-3 text-sm">
                {parsed.name && <p className="font-semibold">{parsed.name}</p>}
                {parsed.experiences.map((e, i) => (
                  <div key={i}>
                    <p className="font-semibold">{e.company}｜{e.title}</p>
                    <p className="text-xs text-muted">{e.period}</p>
                    <ul className="mt-1 list-disc pl-4 text-ink-2">
                      {e.highlights.map((h, j) => (
                        <li key={j}>{h}</li>
                      ))}
                    </ul>
                  </div>
                ))}
                {parsed.skills.length > 0 && <p><span className="label inline">技能：</span>{parsed.skills.join("、")}</p>}
                {parsed.education.map((e, i) => (
                  <p key={i} className="text-ink-2">{e.school} {e.degree}</p>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-muted">沒有履歷</p>
            )}
            {resume && <ResumeEditor resumeId={resume.id} jobId={id} text={resume.text} />}
          </section>
          {jd && (
            <section className="panel p-5 text-sm" data-testid="jd-parsed">
              <p className="folio">Job description</p>
              <h2 className="serif text-lg font-bold">職缺解析</h2>
              {(
                [
                  ["職責", jd.responsibilities],
                  ["必要條件", jd.requirements],
                  ["加分條件", jd.pluses],
                ] as const
              ).map(([h, list]) =>
                list.length ? (
                  <div key={h} className="mt-3">
                    <h3 className="label">{h}</h3>
                    <ul className="list-disc space-y-1 pl-4 text-ink-2">
                      {list.map((x, i) => (
                        <li key={i}>{x}</li>
                      ))}
                    </ul>
                  </div>
                ) : null,
              )}
            </section>
          )}
          <section className="panel p-5 text-sm" aria-labelledby="sess-h">
            <p className="folio">Sessions</p>
            <h2 id="sess-h" className="serif text-lg font-bold">場次紀錄</h2>
            {scored.length > 1 && (
              <div className="mt-3" aria-label="分數趨勢">
                <svg viewBox={`0 0 ${scored.length * 30} 60`} className="h-16 w-full" role="img" aria-label={`分數趨勢：${scored.map((s) => s.report.ai.overall).join("、")}`}>
                  <polyline fill="none" stroke="#a8742a" strokeWidth="2" points={scored.map((s, i) => `${i * 30 + 10},${55 - s.report.ai.overall * 10}`).join(" ")} />
                  {scored.map((s, i) => (
                    <circle key={s.id} cx={i * 30 + 10} cy={55 - s.report.ai.overall * 10} r="3" fill="#17202c" />
                  ))}
                </svg>
              </div>
            )}
            <ul className="mt-3 divide-y divide-rule">
              {(sessions ?? []).map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2">
                  <Link href={`/app/sessions/${s.id}`} className="hover:text-brass">
                    <span className={`tag mr-2 ${s.kind === "live" ? "text-sky" : "text-pine"}`}>{T.sessionKind[s.kind]}</span>
                    {new Date(s.started_at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </Link>
                  <span className="font-mono text-xs text-muted">{s.report?.ai?.overall ? `${s.report.ai.overall}/5` : s.status === "active" ? "進行中" : ""}</span>
                </li>
              ))}
              {(sessions ?? []).length === 0 && <li className="py-2 text-muted">還沒有場次</li>}
            </ul>
            {weak.size > 0 && (
              <>
                <h3 className="label mt-4">反覆出現的弱點</h3>
                <ul className="space-y-1">
                  {Array.from(weak.entries())
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 3)
                    .map(([k, n]) => (
                      <li key={k}>{k}（{n} 次）</li>
                    ))}
                </ul>
              </>
            )}
          </section>
          <DeleteJobButton jobId={id} />
        </aside>
      </div>
    </main>
  );
}
