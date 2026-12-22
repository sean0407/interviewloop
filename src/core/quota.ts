// 方案與額度的判斷。純函式，伺服器端在開新場次前呼叫；前端只負責顯示結果。

export type PlanConfig = {
  id: string;
  name: string;
  price_twd: number;
  price_note: string;
  duration_days: number | null;
  live_minutes: number;
  mock_minutes: number | null;
  mock_sessions_per_7d: number | null;
  mock_session_max_minutes: number | null;
  mock_daily_minutes: number | null;
  max_jobs: number | null;
  draft_limit: number | null;
  full_report_limit: number | null;
  purchasable: boolean;
  visible: boolean;
  sort: number;
};

export type ProfileQuota = {
  plan_id: string;
  plan_started_at: string;
  plan_expires_at: string | null;
  live_seconds_used: number;
  mock_seconds_used: number;
  live_bonus_minutes: number;
  mock_bonus_minutes: number;
};

export type SpendState = { monthSpendUsd: number; capTwd: number; usdToTwd: number; warnRatio: number };

export type QuotaInput = {
  profile: ProfileQuota;
  plans: Record<string, PlanConfig>;
  now: Date;
  spend: SpendState;
  // 模擬面試另需：最近 7 天場次數、今天已用秒數
  mockSessionsLast7d?: number;
  mockSecondsToday?: number;
  jobsCount?: number;
};

export type Decision =
  | { ok: true; plan: PlanConfig; remainingSeconds: number | null; maxSessionSeconds: number }
  | { ok: false; reason: "quota_live" | "quota_mock" | "mock_weekly" | "mock_daily" | "spend_cap" | "plan_expired_free_limit" | "max_jobs"; plan: PlanConfig; message: string };

export const LIVE_SESSION_CAP_SECONDS = 90 * 60;

/** 方案到期就回到免費方案 */
export function effectivePlanId(p: ProfileQuota, now: Date): { planId: string; expired: boolean } {
  if (p.plan_expires_at && new Date(p.plan_expires_at).getTime() <= now.getTime()) return { planId: "free", expired: true };
  return { planId: p.plan_id, expired: false };
}

export function spendStatus(s: SpendState): { spendTwd: number; ratio: number; overCap: boolean; warn: boolean } {
  const spendTwd = s.monthSpendUsd * s.usdToTwd;
  const ratio = s.capTwd > 0 ? spendTwd / s.capTwd : 1;
  return { spendTwd: Math.round(spendTwd * 100) / 100, ratio, overCap: ratio >= 1, warn: ratio >= s.warnRatio };
}

export function liveRemainingSeconds(p: ProfileQuota, plan: PlanConfig): number {
  return Math.max(0, (plan.live_minutes + p.live_bonus_minutes) * 60 - p.live_seconds_used);
}

export function mockRemainingSeconds(p: ProfileQuota, plan: PlanConfig): number | null {
  if (plan.mock_minutes == null) return null;
  return Math.max(0, (plan.mock_minutes + p.mock_bonus_minutes) * 60 - p.mock_seconds_used);
}

export function canStartSession(kind: "live" | "mock", input: QuotaInput): Decision {
  const { planId, expired } = effectivePlanId(input.profile, input.now);
  const plan = input.plans[planId] ?? input.plans["free"];
  const profile: ProfileQuota = expired
    ? { ...input.profile, plan_id: "free", live_seconds_used: 0, mock_seconds_used: 0, live_bonus_minutes: 0, mock_bonus_minutes: 0 }
    : input.profile;

  const spend = spendStatus(input.spend);
  if (spend.overCap) {
    return { ok: false, reason: "spend_cap", plan, message: "本月的服務花費已達上限，暫時無法開新場次。進行中的場次不受影響。" };
  }

  if (kind === "live") {
    const remaining = liveRemainingSeconds(profile, plan);
    if (remaining <= 0) return { ok: false, reason: "quota_live", plan, message: "即時協助的額度已用完。" };
    return { ok: true, plan, remainingSeconds: remaining, maxSessionSeconds: LIVE_SESSION_CAP_SECONDS };
  }

  const remaining = mockRemainingSeconds(profile, plan);
  if (remaining != null && remaining <= 0) return { ok: false, reason: "quota_mock", plan, message: "模擬面試的額度已用完。" };
  if (plan.mock_sessions_per_7d != null && (input.mockSessionsLast7d ?? 0) >= plan.mock_sessions_per_7d) {
    return { ok: false, reason: "mock_weekly", plan, message: `${plan.name}方案每 7 天可練 ${plan.mock_sessions_per_7d} 場，這週已用完。` };
  }
  if (plan.mock_daily_minutes != null && (input.mockSecondsToday ?? 0) >= plan.mock_daily_minutes * 60) {
    return { ok: false, reason: "mock_daily", plan, message: `今天的模擬面試已達 ${plan.mock_daily_minutes} 分鐘上限，明天再練。` };
  }
  const caps = [remaining, plan.mock_session_max_minutes != null ? plan.mock_session_max_minutes * 60 : null].filter((x): x is number => x != null);
  return { ok: true, plan, remainingSeconds: remaining, maxSessionSeconds: caps.length ? Math.min(...caps) : 60 * 60 };
}

export function canCreateJob(input: QuotaInput): { ok: boolean; message?: string } {
  const { planId } = effectivePlanId(input.profile, input.now);
  const plan = input.plans[planId] ?? input.plans["free"];
  if (plan.max_jobs != null && (input.jobsCount ?? 0) >= plan.max_jobs) {
    return { ok: false, message: `${plan.name}方案最多 ${plan.max_jobs} 個目標職缺。` };
  }
  return { ok: true };
}

/** 結算一場的用量：超出剩餘額度的部分記為欠額，不中斷場次 */
/** 與資料庫的 end_session、settle_late_seconds 相同的規則（實際結算在資料庫的交易裡做） */
export function settleUsage(remainingAtStart: number | null, billableSeconds: number): { charged: number; overage: number } {
  if (remainingAtStart == null) return { charged: billableSeconds, overage: 0 };
  const overage = Math.max(0, billableSeconds - remainingAtStart);
  return { charged: billableSeconds, overage };
}
