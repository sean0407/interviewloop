import { describe, expect, it } from "vitest";
import { canStartSession, effectivePlanId, settleUsage, spendStatus, type PlanConfig, type ProfileQuota } from "../../src/core/quota";
import { azureBillableChars, billedModel, estimateCost, summarizeUsage } from "../../src/core/pricing";

const base: Omit<PlanConfig, "id" | "name"> = {
  price_twd: 0, price_note: "", duration_days: null, live_minutes: 0, mock_minutes: null, mock_sessions_per_7d: null, mock_session_max_minutes: null,
  mock_daily_minutes: null, max_jobs: null, draft_limit: null, full_report_limit: null, purchasable: false, visible: true, sort: 0,
};
const plans: Record<string, PlanConfig> = {
  free: { ...base, id: "free", name: "免費", live_minutes: 15, mock_sessions_per_7d: 2, mock_session_max_minutes: 10, max_jobs: 1, draft_limit: 3 },
  trial: { ...base, id: "trial", name: "試用", live_minutes: 30, mock_minutes: 60 },
  sprint14: { ...base, id: "sprint14", name: "14 天衝刺", live_minutes: 180, mock_daily_minutes: 120, duration_days: 14 },
};
const now = new Date("2026-12-07T10:00:00+08:00");
const spend = { monthSpendUsd: 0, capTwd: 1500, usdToTwd: 32, warnRatio: 0.8 };
const trial: ProfileQuota = { plan_id: "trial", plan_started_at: now.toISOString(), plan_expires_at: null, live_seconds_used: 0, mock_seconds_used: 0, live_bonus_minutes: 0, mock_bonus_minutes: 0 };

describe("方案與額度", () => {
  it("試用方案：30 分鐘即時協助、60 分鐘模擬", () => {
    const live = canStartSession("live", { profile: trial, plans, now, spend });
    expect(live.ok && live.remainingSeconds).toBe(1800);
    const mock = canStartSession("mock", { profile: trial, plans, now, spend });
    expect(mock.ok && mock.remainingSeconds).toBe(3600);
  });

  it("額度用完就拒絕", () => {
    const r = canStartSession("live", { profile: { ...trial, live_seconds_used: 1800 }, plans, now, spend });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("quota_live");
    const m = canStartSession("mock", { profile: { ...trial, mock_seconds_used: 3600 }, plans, now, spend });
    expect(!m.ok && m.reason).toBe("quota_mock");
  });

  it("管理者加的額度會算進去", () => {
    const r = canStartSession("live", { profile: { ...trial, live_seconds_used: 1800, live_bonus_minutes: 10 }, plans, now, spend });
    expect(r.ok && r.remainingSeconds).toBe(600);
  });

  it("當月花費達上限就拒絕，80% 時警示", () => {
    expect(spendStatus({ ...spend, monthSpendUsd: 1200 / 32 }).warn).toBe(true);
    expect(spendStatus({ ...spend, monthSpendUsd: 1200 / 32 }).overCap).toBe(false);
    const r = canStartSession("live", { profile: trial, plans, now, spend: { ...spend, monthSpendUsd: 1500 / 32 } });
    expect(!r.ok && r.reason).toBe("spend_cap");
  });

  it("方案到期自動回到免費方案", () => {
    const p = { ...trial, plan_id: "sprint14", plan_expires_at: "2026-12-01T00:00:00Z", live_seconds_used: 10_000 };
    expect(effectivePlanId(p, now)).toEqual({ planId: "free", expired: true });
    const r = canStartSession("live", { profile: p, plans, now, spend });
    expect(r.ok && r.plan.id).toBe("free");
    expect(r.ok && r.remainingSeconds).toBe(15 * 60);
  });

  it("免費方案每 7 天 2 場模擬、每場 10 分鐘", () => {
    const free = { ...trial, plan_id: "free" };
    const ok = canStartSession("mock", { profile: free, plans, now, spend, mockSessionsLast7d: 1 });
    expect(ok.ok && ok.maxSessionSeconds).toBe(600);
    const no = canStartSession("mock", { profile: free, plans, now, spend, mockSessionsLast7d: 2 });
    expect(!no.ok && no.reason).toBe("mock_weekly");
  });

  it("超出剩餘額度的部分記為欠額，不中斷", () => {
    expect(settleUsage(600, 900)).toEqual({ charged: 900, overage: 300 });
    expect(settleUsage(600, 300)).toEqual({ charged: 300, overage: 0 });
  });

  it("費用估算依模型 token、語音秒數、合成字元計價", () => {
    const c = estimateCost({
      llm: [{ model: "claude-sonnet-5-5", inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 0, cacheWriteTokens: 0 }],
      stt: [{ provider: "deepgram", seconds: 600 }],
      tts: [{ provider: "azure", chars: 10_000 }],
    });
    expect(c.llm).toBeCloseTo(2 + 1, 5);
    expect(c.stt).toBeCloseTo(0.048, 5);
    expect(c.tts).toBeCloseTo(0.15, 5);
    expect(c.assumedRates).toBe(false);
  });

  it("查不到單價的模型以主要模型代估，並標示為暫定", () => {
    const c = estimateCost({ llm: [{ model: "claude-unknown", inputTokens: 1_000_000, outputTokens: 0 }], stt: [], tts: [] });
    expect(c.llm).toBeCloseTo(2, 5);
    expect(c.assumedRates).toBe(true);
  });

  it("快速模型單次輸入超過 10 萬 token 用較高單價，彙總後仍分開計算", () => {
    const one = (n: number) => ({ model: billedModel("claude-haiku-5-5", n), inputTokens: n, outputTokens: 0 });
    const many = summarizeUsage({ llm: Array.from({ length: 3 }, () => one(60_000)), stt: [], tts: [] });
    expect(estimateCost(many).llm).toBeCloseTo(0.018, 6);
    expect(estimateCost(summarizeUsage({ llm: [one(60_000), one(200_000)], stt: [], tts: [] })).llm).toBeCloseTo(0.006 + 0.1, 6);
  });

  it("Azure 的漢字每字算 2 個計費字元，標點與英數算 1 個", () => {
    expect(azureBillableChars("你好，Tom 3")).toBe(2 * 2 + 1 + 5);
    expect(azureBillableChars("𠮷")).toBe(2);
  });
});
