// 方案頁：第 9.1 節的正式方案與價格（從資料表讀，不寫死）。額度用完或花費達上限時，開場會被伺服器導來這裡。
import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/Brand";
import { T } from "@/copy/zh";
import { getUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { loadPlans, loadProfile } from "@/server/plans";
import { liveRemainingSeconds, mockRemainingSeconds, type PlanConfig } from "@/core/quota";
import { joinWaitlist } from "./actions";

export const metadata = { title: "方案" };

function features(p: PlanConfig): string[] {
  const out: string[] = [];
  out.push(p.max_jobs == null ? "目標職缺不限" : `${p.max_jobs} 個目標職缺`);
  out.push(p.draft_limit == null ? "全部題目的擬答" : `題庫全部題目＋前 ${p.draft_limit} 題擬答`);
  if (p.mock_sessions_per_7d != null) out.push(`每 7 天 ${p.mock_sessions_per_7d} 場模擬（每場 ${p.mock_session_max_minutes ?? "—"} 分鐘）`);
  else if (p.mock_daily_minutes != null) out.push(`模擬面試不限場次（每天上限 ${p.mock_daily_minutes} 分鐘）`);
  else if (p.mock_minutes != null) out.push(`模擬面試 ${p.mock_minutes} 分鐘`);
  out.push(p.full_report_limit == null ? "每場完整檢討報告" : `${p.full_report_limit} 份完整檢討報告`);
  return out;
}

function liveLabel(p: PlanConfig) {
  if (p.id === "addon") return "每小時，用完可加購";
  return p.live_minutes >= 60 && p.live_minutes % 60 === 0 ? `${p.live_minutes / 60} 小時` : `${p.live_minutes} 分鐘`;
}

export default async function PricingPage({ searchParams }: PageProps<"/pricing">) {
  const sp = await searchParams;
  const reason = typeof sp.reason === "string" ? sp.reason : "";
  const db = adminClient();
  const user = await getUser();
  const [plans, profile] = await Promise.all([loadPlans(db), user ? loadProfile(db, user.id) : Promise.resolve(null)]);
  const visible = Object.values(plans).filter((p) => p.visible).sort((a, b) => a.sort - b.sort);
  const current = profile ? plans[profile.plan_id] ?? plans.free : null;
  const joined = new Set<string>();
  if (user) {
    const { data } = await db.from("waitlist").select("plan_id").eq("user_id", user.id);
    for (const w of data ?? []) joined.add(w.plan_id);
  }
  const liveLeft = profile && current ? Math.floor(liveRemainingSeconds(profile, current) / 60) : null;
  const mockLeft = profile && current ? mockRemainingSeconds(profile, current) : null;

  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-6xl px-6 py-12" data-testid="pricing-page">
        <p className="folio">Plans</p>
        <h1 className="serif mt-2 text-4xl font-bold">方案與價格</h1>
        <p className="mt-3 max-w-2xl text-lg leading-8 text-ink-2">第一版還沒有開放付費。按「我要付費」會把你登記到候補名單，開放時我們會先通知你，不會收取任何費用。</p>

        {reason && (
          <div className="mt-6 rounded border border-rust/40 bg-rust/5 p-4" role="status" data-testid="pricing-reason" data-reason={reason}>
            <p className="font-semibold text-rust">{T.quotaReason[reason] ?? "目前無法開始新的場次"}</p>
            <p className="mt-1 text-sm text-ink-2">
              {reason === "spend_cap"
                ? "這是整個服務本月的花費上限，不是你個人的額度。下個月會自動恢復；進行中的場次不受影響。"
                : "進行中的場次不會被中斷。需要更多時間可以登記下方方案的候補，或聯絡管理者手動加額度。"}
            </p>
          </div>
        )}

        {profile && current && (
          <section className="panel mt-6 flex flex-wrap items-center gap-x-8 gap-y-2 p-4 text-sm" data-testid="current-plan" data-plan={current.id}>
            <span>
              目前方案：<strong className="serif text-base">{current.name}</strong>
            </span>
            <span>即時協助剩 <strong data-testid="live-left">{liveLeft}</strong> 分鐘</span>
            <span>模擬面試{mockLeft == null ? "依方案規則" : <>剩 <strong data-testid="mock-left">{Math.floor(mockLeft / 60)}</strong> 分鐘</>}</span>
            {profile.plan_expires_at && <span>到期日：{new Date(profile.plan_expires_at).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei" })}</span>}
          </section>
        )}

        <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {visible.map((p) => (
            <article key={p.id} className={`panel flex flex-col p-6 ${current?.id === p.id ? "ring-2 ring-brass" : ""}`} data-testid="plan-card" data-plan={p.id}>
              <h2 className="serif text-2xl font-bold">{p.name}</h2>
              <p className="mt-3">
                <span className="serif text-3xl font-bold">NT${p.price_twd}</span>
                {p.price_note && <span className="ml-2 text-sm text-muted">{p.price_note}</span>}
              </p>
              <p className="mt-4 text-sm font-semibold text-pine">即時協助：{liveLabel(p)}</p>
              <ul className="mt-3 flex-1 space-y-2 text-sm leading-6 text-ink-2">
                {features(p).map((f) => (
                  <li key={f}>・{f}</li>
                ))}
              </ul>
              {p.purchasable &&
                (joined.has(p.id) ? (
                  <p className="mt-5 rounded border border-pine/40 bg-pine/5 p-2 text-center text-sm text-pine" data-testid="waitlist-done">已登記候補，開放時會通知你</p>
                ) : user ? (
                  <form action={joinWaitlist} className="mt-5">
                    <input type="hidden" name="planId" value={p.id} />
                    <input type="hidden" name="reason" value={reason} />
                    <button className="btn btn-brass w-full" data-testid="waitlist-btn">我要付費</button>
                  </form>
                ) : (
                  <Link href={`/login?next=${encodeURIComponent("/pricing")}`} className="btn btn-ghost mt-5 w-full">登入後登記</Link>
                ))}
            </article>
          ))}
        </div>
        <p className="mt-6 text-sm text-muted">各方案的即時協助時數是暫定值，會依實際的服務成本調整。邀請碼註冊的試用方案：即時協助 30 分鐘、模擬面試 60 分鐘、全部擬答、目標職缺不限。</p>
      </main>
      <PublicFooter />
    </>
  );
}
