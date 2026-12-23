import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { QuotaCard } from "@/components/QuotaCard";
import { LinkButton } from "@/components/Pending";
import { daysUntil } from "@/core/dates";
import { nextStep, sortJobs, type NextStep } from "@/core/next-step";

export const metadata = { title: "面試" };

const dateLabel = (d: string) => new Date(`${d}T00:00:00+08:00`).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "long", day: "numeric", weekday: "short" });

const STEP_LABEL: Record<NextStep, string> = {
  questions: "準備題目",
  answers: "把答案改成自己的話",
  mock: "練一次模擬面試",
  live: "開始面試",
  review: "看面試紀錄",
};

export default async function Dashboard(props: PageProps<"/app">) {
  const sp = await props.searchParams;
  const { profile } = await requireProfile("/app");
  const supabase = await createClient();
  const [plans, { data: rows }, { data: counts }, { data: mocks }] = await Promise.all([
    loadPlans(adminClient()),
    supabase.from("jobs").select("id,company,title,interview_date,created_at").order("created_at", { ascending: false }),
    supabase.from("questions").select("job_id,status"),
    supabase.from("sessions").select("job_id").eq("kind", "mock"),
  ]);
  const jobs = sortJobs(rows ?? []).map((j) => {
    const qs = (counts ?? []).filter((q) => q.job_id === j.id);
    const p = {
      total: qs.length,
      finalized: qs.filter((q) => q.status === "finalized").length,
      mocks: (mocks ?? []).filter((m) => m.job_id === j.id).length,
      days: j.interview_date ? daysUntil(j.interview_date) : null,
    };
    return { ...j, ...p, step: nextStep(p) };
  });
  const [first, ...rest] = jobs;
  const href = (id: string, s: NextStep) => (s === "mock" ? `/app/jobs/${id}/mock` : s === "live" ? `/app/jobs/${id}/live` : s === "review" ? "/app/history" : `/app/jobs/${id}`);
  const progress = (j: { total: number; finalized: number }) => (j.total ? `${j.total} 題裡有 ${j.finalized} 題已定稿` : "還沒有題目");

  return (
    <main id="main" className="page">
      {sp.denied === "admin" && <p className="note note-bad mb-6">只有管理者可以進入管理頁。</p>}
      {!first ? (
        <section>
          <h1 className="title">你要面試哪個職位？</h1>
          <p className="mt-3 max-w-[32em] text-lg">放進履歷和職缺描述，就會整理出可能被問的題目和答案草稿。</p>
          <LinkButton href="/app/jobs/new" className="btn btn-hi mt-6">新增職缺</LinkButton>
        </section>
      ) : (
        <>
          <section aria-labelledby="next-h" data-testid="next-job">
            {first.days != null && first.days > 0 ? (
              <>
                <p className="text-lg font-bold sm:text-xl">距離面試</p>
                <p className="days">{first.days} 天</p>
              </>
            ) : first.days === 0 ? (
              <p className="days">今天</p>
            ) : null}
            <h1 id="next-h" className="title mt-4">
              {first.company}　{first.title}
            </h1>
            <p className="mt-1 text-lg">
              {first.interview_date ? `${dateLabel(first.interview_date)}，` : ""}
              {progress(first)}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <LinkButton href={href(first.id, first.step)} className="btn btn-hi" data-testid="next-step">{STEP_LABEL[first.step]}</LinkButton>
              {first.step !== "questions" && first.step !== "answers" && <LinkButton href={`/app/jobs/${first.id}`} className="btn btn-line">看題目</LinkButton>}
              {first.step !== "mock" && first.total > 0 && <LinkButton href={`/app/jobs/${first.id}/mock`} className="btn btn-line">模擬面試</LinkButton>}
              {first.step !== "live" && first.step !== "review" && first.total > 0 && <LinkButton href={`/app/jobs/${first.id}/live`} className="btn btn-line">開始面試</LinkButton>}
            </div>
          </section>
          <div className="mt-14">
            {rest.length > 0 && (
              <ul data-testid="job-list">
                {rest.map((j) => (
                  <li key={j.id}>
                    <Link href={`/app/jobs/${j.id}`} className="line flex-wrap gap-y-0 sm:flex-nowrap">
                      <span className="w-full min-w-0 flex-1 text-lg font-bold sm:w-auto">
                        {j.company}　{j.title}
                      </span>
                      <span className="shrink-0">{progress(j)}</span>
                      {j.interview_date && <span className="ml-auto shrink-0 text-right font-bold sm:ml-0 sm:w-36">{j.days! < 0 ? "已面試" : dateLabel(j.interview_date)}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <LinkButton href="/app/jobs/new" className="line text-lg font-bold">＋ 新增職缺</LinkButton>
          </div>
        </>
      )}
      <div className="rule mt-6 pt-6">
        <QuotaCard profile={profile} plan={plans[profile.plan_id] ?? plans.free} />
      </div>
    </main>
  );
}
