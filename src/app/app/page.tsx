import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { QuotaCard } from "@/components/QuotaCard";
import { T } from "@/copy/zh";

export const metadata = { title: "目標職缺" };

function countdown(date: string | null) {
  if (!date) return null;
  const days = Math.ceil((new Date(date + "T00:00:00+08:00").getTime() - Date.now()) / 86400_000);
  if (days < 0) return "已面試";
  if (days === 0) return "今天面試";
  return `${days} 天後面試`;
}

export default async function Dashboard(props: PageProps<"/app">) {
  const sp = await props.searchParams;
  const { profile } = await requireProfile("/app");
  const supabase = await createClient();
  const plans = await loadPlans(adminClient());
  const { data: jobs } = await supabase.from("jobs").select("id,company,title,category,language,interview_date,bank_status,created_at").order("created_at", { ascending: false });
  const { data: counts } = await supabase.from("questions").select("job_id,status");
  const stat = new Map<string, { total: number; final: number }>();
  for (const q of counts ?? []) {
    const s = stat.get(q.job_id) ?? { total: 0, final: 0 };
    s.total++;
    if (q.status === "finalized") s.final++;
    stat.set(q.job_id, s);
  }
  return (
    <main className="mx-auto grid max-w-6xl gap-8 px-6 py-10 md:grid-cols-[1fr_300px]">
      <section>
        {sp.denied === "admin" && <p className="mb-4 rounded border border-rust/40 p-3 text-sm text-rust">只有管理者可以進入管理頁。</p>}
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="folio">Dossiers</p>
            <h1 className="serif text-3xl font-bold">目標職缺</h1>
          </div>
          <Link href="/app/jobs/new" className="btn btn-primary">新增目標職缺</Link>
        </div>
        {(jobs ?? []).length === 0 ? (
          <div className="panel mt-8 p-10 text-center">
            <p className="serif text-xl font-bold">從一個你想面試的職位開始</p>
            <p className="mt-2 text-ink-2">上傳履歷、貼上職缺描述，三分鐘內就有預測題與擬答。</p>
            <Link href="/app/jobs/new" className="btn btn-brass mt-6">建立第一個目標職缺</Link>
          </div>
        ) : (
          <ul className="mt-8 grid gap-4" data-testid="job-list">
            {(jobs ?? []).map((j) => {
              const s = stat.get(j.id);
              const cd = countdown(j.interview_date);
              return (
                <li key={j.id}>
                  <Link href={`/app/jobs/${j.id}`} className="panel group flex flex-col items-start justify-between gap-3 p-5 sm:flex-row sm:items-center sm:gap-6 transition hover:border-ink-2">
                    <div>
                      <p className="text-sm text-muted">{T.categoryShort[j.category]}・{T.language[j.language]}面試</p>
                      <p className="serif mt-1 text-xl font-bold group-hover:text-brass">
                        {j.company}・{j.title}
                      </p>
                      <p className="mt-1 text-sm text-ink-2">
                        題庫 {s?.total ?? 0} 題・已定稿 {s?.final ?? 0} 題
                      </p>
                    </div>
                    {cd && <span className="tag shrink-0 text-brass">{cd}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <aside className="space-y-4">
        <QuotaCard profile={profile} plan={plans[profile.plan_id] ?? plans.free} />
        <div className="panel p-5 text-sm leading-6 text-ink-2">
          <p className="folio mb-2">Tip</p>
          第一次用即時協助前，建議先在模擬面試中開啟「協助視窗」練一次，熟悉一邊聽、一邊看提示、一邊回答的節奏。
        </div>
      </aside>
    </main>
  );
}
