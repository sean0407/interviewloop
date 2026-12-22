import Link from "next/link";
import type { PlanConfig } from "@/core/quota";
import { liveRemainingSeconds, mockRemainingSeconds } from "@/core/quota";
import type { ProfileRow } from "@/server/plans";

function mins(s: number) {
  return Math.floor(s / 60);
}

export function QuotaCard({ profile, plan }: { profile: ProfileRow; plan: PlanConfig }) {
  const live = liveRemainingSeconds(profile, plan);
  const mock = mockRemainingSeconds(profile, plan);
  const liveTotal = (plan.live_minutes + profile.live_bonus_minutes) * 60;
  return (
    <section className="panel p-5" aria-label="方案與剩餘額度" data-testid="quota-card">
      <div className="flex items-baseline justify-between">
        <p className="folio">Plan</p>
        <Link href="/pricing" className="text-sm text-brass underline-offset-4 hover:underline">方案</Link>
      </div>
      <p className="serif mt-1 text-xl font-bold">{plan.name}方案</p>
      {profile.plan_expires_at && <p className="text-sm text-muted">到期日：{new Date(profile.plan_expires_at).toLocaleDateString("zh-TW")}</p>}
      <dl className="mt-4 space-y-3 text-sm">
        <div>
          <div className="flex justify-between">
            <dt>即時協助剩餘</dt>
            <dd className="font-mono" data-testid="live-remaining">{mins(live)} 分鐘</dd>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-paper-2">
            <div className="h-full bg-pine" style={{ width: `${liveTotal ? Math.min(100, (live / liveTotal) * 100) : 0}%` }} />
          </div>
        </div>
        <div className="flex justify-between">
          <dt>模擬面試剩餘</dt>
          <dd className="font-mono" data-testid="mock-remaining">{mock == null ? (plan.mock_sessions_per_7d ? `每 7 天 ${plan.mock_sessions_per_7d} 場` : "不限") : `${mins(mock)} 分鐘`}</dd>
        </div>
      </dl>
      {live <= 0 && (
        <p className="mt-4 text-sm text-rust">
          即時協助的額度已用完。<Link href="/pricing" className="underline">看方案</Link>
        </p>
      )}
    </section>
  );
}
