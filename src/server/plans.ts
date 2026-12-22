// 方案、額度與花費的資料讀取；判斷邏輯在 src/core/quota.ts。
import type { SupabaseClient } from "@supabase/supabase-js";
import { canStartSession, effectivePlanId, spendStatus, type Decision, type PlanConfig, type ProfileQuota, type SpendState } from "../core/quota";

export async function loadPlans(db: SupabaseClient): Promise<Record<string, PlanConfig>> {
  const { data, error } = await db.from("plan_configs").select("*").order("sort");
  if (error) throw error;
  return Object.fromEntries((data as PlanConfig[]).map((p) => [p.id, p]));
}

export async function loadSettings(db: SupabaseClient) {
  const { data, error } = await db.from("app_settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return data as { monthly_cap_twd: number; usd_to_twd: number; warn_ratio: number; invite_required: boolean; stt_provider: string | null };
}

export async function loadSpend(db: SupabaseClient, now = new Date()): Promise<SpendState> {
  const s = await loadSettings(db);
  const { data, error } = await db.rpc("month_spend_usd", { p_at: now.toISOString() });
  if (error) throw error;
  return { monthSpendUsd: Number(data ?? 0), capTwd: Number(s.monthly_cap_twd), usdToTwd: Number(s.usd_to_twd), warnRatio: Number(s.warn_ratio) };
}

export type ProfileRow = ProfileQuota & {
  id: string;
  email: string;
  display_name: string;
  job_category: string | null;
  overage_seconds: number;
  full_reports_used?: number;
  settings: { display_mode?: "points" | "full"; zh_assist?: boolean; save_own_audio?: boolean };
  live_rules_accepted_at?: string | null;
  created_at: string;
};

/** 方案到期時把資料庫中的方案改回免費並重設用量（到期當下的第一次讀取時執行） */
export async function applyExpiry(db: SupabaseClient, p: ProfileRow, now = new Date()): Promise<ProfileRow> {
  const { expired } = effectivePlanId(p, now);
  if (!expired) return p;
  const patch = {
    plan_id: "free",
    plan_started_at: now.toISOString(),
    plan_expires_at: null,
    live_seconds_used: 0,
    mock_seconds_used: 0,
    live_bonus_minutes: 0,
    mock_bonus_minutes: 0,
    full_reports_used: 0,
  };
  await db.from("profiles").update(patch).eq("id", p.id);
  return { ...p, ...patch };
}

export async function loadProfile(db: SupabaseClient, userId: string): Promise<ProfileRow | null> {
  const { data, error } = await db.from("profiles").select("*").eq("id", userId).maybeSingle();
  if (error) throw error; // 查詢失敗不能當成「沒有資料」放行
  if (!data) return null;
  return applyExpiry(db, data as ProfileRow);
}

export async function decideSession(db: SupabaseClient, userId: string, kind: "live" | "mock", now = new Date()): Promise<Decision & { profile: ProfileRow | null }> {
  const profile = await loadProfile(db, userId);
  const plans = await loadPlans(db);
  if (!profile) return { ok: false, reason: "quota_live", plan: plans.free, message: "尚未完成註冊。", profile };
  const spend = await loadSpend(db, now);
  let mockSessionsLast7d = 0;
  let mockSecondsToday = 0;
  if (kind === "mock") {
    const since = new Date(now.getTime() - 7 * 86400_000).toISOString();
    // 讀用量帳本（使用者刪除場次或職缺不會讓次數與分鐘歸零）
    const { count, error: e1 } = await db.from("session_ledger").select("session_id", { count: "exact", head: true }).eq("user_id", userId).eq("kind", "mock").gte("started_at", since);
    if (e1) throw e1;
    mockSessionsLast7d = count ?? 0;
    // 台灣時間（UTC+8，無日光節約）的當天零點
    const tw = 8 * 3600_000;
    const dayStart = Math.floor((now.getTime() + tw) / 86400_000) * 86400_000 - tw;
    const { data, error: e2 } = await db
      .from("session_ledger")
      .select("billable_seconds")
      .eq("user_id", userId)
      .eq("kind", "mock")
      .gte("started_at", new Date(dayStart).toISOString());
    if (e2) throw e2;
    mockSecondsToday = (data ?? []).reduce((s, r) => s + (r.billable_seconds ?? 0), 0);
  }
  const d = canStartSession(kind, { profile, plans, now, spend, mockSessionsLast7d, mockSecondsToday });
  return { ...d, profile };
}

export { spendStatus };
