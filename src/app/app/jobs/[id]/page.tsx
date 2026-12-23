import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { LinkButton } from "@/components/Pending";
import { ForgetDraft } from "@/components/ForgetDraft";
import { T } from "@/copy/zh";
import type { Fit, JdParsed, ResumeParsed } from "@/core/ai/schemas";
import { BankSection, type QuestionView } from "./BankSection";
import { DeleteJobButton, ReanalyzeButton, ResumeEditor } from "./JobControls";
import { daysUntil } from "@/core/dates";

export const metadata = { title: "準備面試" };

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
  const days = job.interview_date ? daysUntil(job.interview_date) : null;
  const scores = (sessions ?? []).map((s) => s.report?.ai?.overall as number | undefined).filter(Boolean).reverse();
  const weak = new Map<string, number>();
  for (const s of sessions ?? []) for (const n of s.report?.ai?.nextSteps ?? []) weak.set(n.title, (weak.get(n.title) ?? 0) + 1);
  const repeated = [...weak].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const probes = fit?.likelyProbes ?? [];

  return (
    <main id="main" className="page">
      <ForgetDraft />
      <header className="mb-12">
        <h1 className="title">
          {job.company}　{job.title}
        </h1>
        <p className="mt-1 text-lg">
          {T.language[job.language]}面試
          {days != null && `，${days > 0 ? `還有 ${days} 天` : days === 0 ? "就是今天" : "面試日已過"}`}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <LinkButton href={`/app/jobs/${id}/live`} className="btn" data-testid="start-live">開始面試</LinkButton>
          <LinkButton href={`/app/jobs/${id}/mock`} className="btn btn-line" data-testid="start-mock">模擬面試</LinkButton>
        </div>
      </header>

      <BankSection jobId={id} questions={qviews} draftLimit={limit} bankStatus={job.bank_status} />

      <div className="mt-16">
        <Fold title="履歷和這個職缺對得上嗎" open={!qviews.length} testId="fit-summary">
          {fit ? (
            <>
              <p className="max-w-3xl text-lg">{fit.summary}</p>
              <div className="mt-6 grid gap-8 md:grid-cols-2">
                <div>
                  <h3 className="label">對得上</h3>
                  <ul className="space-y-3">
                    {fit.matched.map((m, i) => (
                      <li key={i}>
                        <span className="font-bold">{m.requirement}</span>
                        <span className="block">{m.evidence}</span>
                      </li>
                    ))}
                    {fit.matched.length === 0 && <li>沒有明顯對得上的條件</li>}
                  </ul>
                </div>
                <div>
                  <h3 className="label">還缺</h3>
                  <ul className="space-y-3">
                    {fit.gaps.map((g, i) => (
                      <li key={i}>{g}</li>
                    ))}
                    {fit.gaps.length === 0 && <li>沒有明顯缺口</li>}
                  </ul>
                </div>
              </div>
              {probes.length > 0 && (
                <>
                  <h3 className="label mt-8">最可能被追問</h3>
                  <ul className="max-w-3xl space-y-3">
                    {probes.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <ReanalyzeButton jobId={id} />
          )}
        </Fold>

        <Fold title="履歷" testId="resume-parsed">
          {parsed ? (
            <div className="max-w-3xl space-y-5">
              {parsed.name && <p className="font-bold">{parsed.name}</p>}
              {parsed.experiences.map((e, i) => (
                <div key={i}>
                  <p className="font-bold">{e.company}｜{e.title}</p>
                  <p className="text-muted">{e.period}</p>
                  <ul className="mt-1 list-disc pl-5">
                    {e.highlights.map((h, j) => (
                      <li key={j}>{h}</li>
                    ))}
                  </ul>
                </div>
              ))}
              {parsed.skills.length > 0 && <p>技能：{parsed.skills.join("、")}</p>}
              {parsed.education.map((e, i) => (
                <p key={i}>{e.school} {e.degree}</p>
              ))}
            </div>
          ) : (
            <p>這個職缺沒有履歷。</p>
          )}
          {resume && <ResumeEditor resumeId={resume.id} jobId={id} text={resume.text} />}
        </Fold>

        {jd && (
          <Fold title="職缺條件" testId="jd-parsed">
            <div className="grid gap-8 md:grid-cols-3">
              {(
                [
                  ["工作內容", jd.responsibilities],
                  ["必要條件", jd.requirements],
                  ["加分條件", jd.pluses],
                ] as const
              ).map(([h, list]) =>
                list.length ? (
                  <div key={h}>
                    <h3 className="label">{h}</h3>
                    <ul className="list-disc space-y-1 pl-5">
                      {list.map((x, i) => (
                        <li key={i}>{x}</li>
                      ))}
                    </ul>
                  </div>
                ) : null,
              )}
            </div>
          </Fold>
        )}

        <Fold title={`練習和面試紀錄（${(sessions ?? []).length}）`} testId="job-sessions">
          {scores.length > 1 && <p className="mb-2">分數變化：<b className="tabular-nums">{scores.join(" → ")}</b></p>}
          {repeated.length > 0 && <p className="mb-2">一再出現的弱點：<b>{repeated.map(([k, n]) => `${k}（${n} 次）`).join("、")}</b></p>}
          <ul>
            {(sessions ?? []).map((s) => (
              <li key={s.id}>
                <Link href={`/app/sessions/${s.id}`} className="line !border-t !border-rule">
                  <span className="flex-1 font-bold">{T.sessionKind[s.kind]}</span>
                  <span>{new Date(s.started_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  <span className="w-16 text-right">{s.report?.ai?.overall ? `${s.report.ai.overall} 分` : s.status === "active" ? "進行中" : ""}</span>
                </Link>
              </li>
            ))}
            {(sessions ?? []).length === 0 && <li>還沒有紀錄。</li>}
          </ul>
        </Fold>
        <div className="rule pt-6">
          <DeleteJobButton jobId={id} />
        </div>
      </div>
    </main>
  );
}

function Fold({ title, open, testId, children }: { title: string; open?: boolean; testId: string; children: React.ReactNode }) {
  return (
    <details className="group border-t-2 border-ink" data-testid={testId} open={open}>
      <summary className="flex min-h-16 items-center gap-4 py-3 text-lg font-bold [&::-webkit-details-marker]:hidden">
        <span className="flex-1">{title}</span>
        <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45">＋</span>
      </summary>
      <div className="pb-8">{children}</div>
    </details>
  );
}
