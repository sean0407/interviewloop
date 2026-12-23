import type { PlanConfig } from "@/core/quota";
import { liveRemainingSeconds, mockRemainingSeconds } from "@/core/quota";
import type { ProfileRow } from "@/server/plans";

const mins = (s: number) => Math.floor(s / 60);

/** 方案與剩餘時間，一行講完 */
export function QuotaCard({ profile, plan }: { profile: ProfileRow; plan: PlanConfig }) {
  const live = liveRemainingSeconds(profile, plan);
  const mock = mockRemainingSeconds(profile, plan);
  return (
    <section aria-label="方案與剩餘時間" data-testid="quota-card" data-plan={plan.id}>
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        <div className="flex gap-2">
          <dt className="text-muted">方案</dt>
          <dd className="font-bold">{/方案$/.test(plan.name) ? plan.name : `${plan.name}方案`}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-muted">面試提示剩</dt>
          <dd className={`font-bold ${live <= 0 ? "text-bad" : ""}`} data-testid="live-remaining">{mins(live)} 分鐘</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-muted">模擬面試剩</dt>
          <dd className="font-bold" data-testid="mock-remaining">{mock == null ? (plan.mock_sessions_per_7d ? `每 7 天 ${plan.mock_sessions_per_7d} 場` : "不限") : `${mins(mock)} 分鐘`}</dd>
        </div>
        {profile.plan_expires_at && (
          <div className="flex gap-2">
            <dt className="text-muted">到期日</dt>
            <dd className="font-bold">{new Date(profile.plan_expires_at).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei" })}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
