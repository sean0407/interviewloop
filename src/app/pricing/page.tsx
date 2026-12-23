// 目前不收費。這一頁回答兩件事：能用多少、用完怎麼辦。額度用完或花費達上限時，開場會被伺服器導來這裡。
import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/Brand";
import { BRAND } from "@/config/brand";
import { T } from "@/copy/zh";
import { getUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { loadPlans, loadProfile } from "@/server/plans";
import { liveRemainingSeconds, mockRemainingSeconds } from "@/core/quota";

export const metadata = { title: "免費使用" };

export default async function PricingPage({ searchParams }: PageProps<"/pricing">) {
  const sp = await searchParams;
  const reason = typeof sp.reason === "string" && Object.hasOwn(T.quotaReason, sp.reason) ? sp.reason : "";
  const db = adminClient();
  const user = await getUser();
  const [plans, profile] = await Promise.all([loadPlans(db), user ? loadProfile(db, user.id) : Promise.resolve(null)]);
  const current = profile ? (plans[profile.plan_id] ?? plans.free) : null;
  const liveLeft = profile && current ? Math.floor(liveRemainingSeconds(profile, current) / 60) : null;
  const mockLeft = profile && current ? mockRemainingSeconds(profile, current) : null;
  const trial = plans.trial;

  return (
    <>
      <PublicHeader />
      <main id="main" className="page" data-testid="pricing-page">
        {reason ? (
          <div role="status" data-testid="pricing-reason" data-reason={reason}>
            <h1 className="title">{T.quotaReason[reason]}</h1>
            <p className="mt-3 max-w-2xl text-lg">{T.quotaNext[reason] ?? BRAND.supportNote}</p>
          </div>
        ) : (
          <>
            <h1 className="title">目前免費</h1>
            <p className="mt-3 max-w-2xl text-lg">用邀請碼建立帳號就能用，不用填付款資料。</p>
          </>
        )}

        {profile && current ? (
          <section className="mt-10" data-testid="current-plan" data-plan={current.id} aria-label="剩餘時間">
            <dl className="flex flex-wrap gap-x-16 gap-y-6">
              <div>
                <dt className="font-bold">面試提示剩</dt>
                <dd className="display">
                  <span className="text-6xl" data-testid="live-left">{liveLeft}</span> 分鐘
                </dd>
              </div>
              <div>
                <dt className="font-bold">模擬面試{mockLeft == null ? "" : "剩"}</dt>
                <dd className="display">
                  {mockLeft == null ? (
                    <span className="text-3xl">{current.mock_sessions_per_7d ? `每 7 天 ${current.mock_sessions_per_7d} 場` : "不限"}</span>
                  ) : (
                    <>
                      <span className="text-6xl" data-testid="mock-left">{Math.floor(mockLeft / 60)}</span> 分鐘
                    </>
                  )}
                </dd>
              </div>
            </dl>
            <Link href="/app" className="btn mt-10">回到面試</Link>
          </section>
        ) : (
          <section className="mt-10" aria-label="可以用多少">
            {trial && (
              <dl className="flex flex-wrap gap-x-16 gap-y-6" data-testid="trial">
                <div>
                  <dt className="font-bold">面試提示</dt>
                  <dd className="display">
                    <span className="text-6xl">{trial.live_minutes}</span> 分鐘
                  </dd>
                </div>
                {trial.mock_minutes != null && (
                  <div>
                    <dt className="font-bold">模擬面試</dt>
                    <dd className="display">
                      <span className="text-6xl">{trial.mock_minutes}</span> 分鐘
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="font-bold">職缺</dt>
                  <dd className="display">
                    {trial.max_jobs == null ? <span className="text-6xl">不限</span> : <><span className="text-6xl">{trial.max_jobs}</span> 個</>}
                  </dd>
                </div>
              </dl>
            )}
            <Link href="/login" className="btn btn-hi mt-10">用邀請碼開始</Link>
          </section>
        )}
      </main>
      <PublicFooter />
    </>
  );
}
