// 管理頁要看的資料。只在 requireAdmin 之後以伺服器權限讀取。
import type { SupabaseClient } from "@supabase/supabase-js";
import { estimateCost, STT_RATES, type Usage } from "../core/pricing";
import { providerName } from "../core/provider-env";
import { resolveStt, hasKey, STT_CHOICES, sttLabel, sttReady } from "../core/stt/choice";
import { liveRemainingSeconds, mockRemainingSeconds, effectivePlanId, spendStatus } from "../core/quota";
import { latencyStat, summarizeLatency } from "../core/latency";
import { loadPlans, loadSpend, loadSettings } from "./plans";

export function taipeiMonthStart(now = new Date()): Date {
  const tw = new Date(now.getTime() + 8 * 3600_000);
  return new Date(Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), 1) - 8 * 3600_000);
}

export async function spendOverview(db: SupabaseClient, now = new Date()) {
  const [spend, settings] = await Promise.all([loadSpend(db, now), loadSettings(db)]);
  const st = spendStatus(spend);
  const since = taipeiMonthStart(now).toISOString();
  const [{ data: ss }, { data: ev }] = await Promise.all([
    db.from("session_ledger").select("usage").gte("started_at", since).limit(10000),
    db.from("usage_events").select("usage,est_cost_usd").gte("created_at", since).limit(10000),
  ]);
  const share = { llm: 0, stt: 0, tts: 0 };
  for (const r of [...(ss ?? []), ...(ev ?? [])]) {
    const u = (r.usage ?? {}) as Partial<Usage>;
    const c = estimateCost({ llm: u.llm ?? [], stt: u.stt ?? [], tts: u.tts ?? [] });
    share.llm += c.llm;
    share.stt += c.stt;
    share.tts += c.tts;
  }
  // 沒有細項的手動花費（例如管理者補登）計入「其他」
  const other = Math.max(0, spend.monthSpendUsd - share.llm - share.stt - share.tts);
  return { ...st, capTwd: Number(settings.monthly_cap_twd), warnRatio: Number(settings.warn_ratio), usdToTwd: spend.usdToTwd, monthSpendUsd: spend.monthSpendUsd, share: { ...share, other } };
}

/** 語音辨識的目前選擇，以及每一家能不能用 */
export async function sttOverview(db: SupabaseClient) {
  const settings = await loadSettings(db);
  const fake = providerName("STT_PROVIDER") === "fake";
  const used = resolveStt(settings.stt_provider);
  // 假服務模式下仍顯示管理者選過的那一家，切換到真實服務後就會套用
  const selected = STT_CHOICES.find((c) => c.id === settings.stt_provider)?.id ?? (used === "fake" ? null : used);
  // OpenAI 一種價格；Deepgram 依實際使用的中英夾雜模式計價
  const rate = { openai: STT_RATES.openai, deepgram: STT_RATES["deepgram-multi"] };
  return {
    fake,
    selected,
    choices: STT_CHOICES.map((c) => ({ id: c.id, name: c.name, model: c.model, ready: sttReady(c.id), hasKey: hasKey(c.id), usdPerHour: rate[c.id].perMinute * 120 })),
  };
}

export async function usersOverview(db: SupabaseClient, q: string, now = new Date()) {
  const plans = await loadPlans(db);
  let query = db.from("profiles").select("*").order("created_at", { ascending: false }).limit(100);
  if (q) query = query.ilike("email", `%${q.replace(/[%_]/g, "")}%`);
  const { data } = await query;
  return {
    plans,
    users: (data ?? []).map((p) => {
      const { planId, expired } = effectivePlanId(p, now);
      const plan = plans[planId] ?? plans.free;
      const prof = expired ? { ...p, live_seconds_used: 0, mock_seconds_used: 0, live_bonus_minutes: 0, mock_bonus_minutes: 0 } : p;
      const mock = mockRemainingSeconds(prof, plan);
      return {
        id: p.id as string,
        email: p.email as string,
        jobCategory: p.job_category as string | null,
        planId: p.plan_id as string,
        planName: plan.name,
        expired,
        expiresAt: p.plan_expires_at as string | null,
        liveBonus: p.live_bonus_minutes as number,
        mockBonus: p.mock_bonus_minutes as number,
        liveLeftMin: Math.floor(liveRemainingSeconds(prof, plan) / 60),
        mockLeftMin: mock == null ? null : Math.floor(mock / 60),
        overageMin: Math.round((p.overage_seconds ?? 0) / 60),
      };
    }),
  };
}

export async function sessionLog(db: SupabaseClient, userIds: string[] | null, limit = 50) {
  let query = db
    .from("sessions")
    .select("id,user_id,kind,mode,status,started_at,ended_at,billable_seconds,overage_seconds,usage,est_cost_usd")
    .order("started_at", { ascending: false })
    .limit(limit);
  if (userIds) query = query.in("user_id", userIds.length ? userIds : ["00000000-0000-0000-0000-000000000000"]);
  const { data: ss } = await query;
  const ids = (ss ?? []).map((s) => s.id);
  const uids = [...new Set((ss ?? []).map((s) => s.user_id))];
  const [{ data: ms }, { data: errs }, { data: profs }] = await Promise.all([
    ids.length ? db.from("session_metrics").select("session_id,name,value,meta").in("session_id", ids) : Promise.resolve({ data: [] as { session_id: string; name: string; value: number; meta: Record<string, unknown> }[] }),
    ids.length ? db.from("error_events").select("session_id,source,message,created_at").in("session_id", ids).order("created_at", { ascending: false }) : Promise.resolve({ data: [] as { session_id: string; source: string; message: string; created_at: string }[] }),
    uids.length ? db.from("profiles").select("id,email").in("id", uids) : Promise.resolve({ data: [] as { id: string; email: string }[] }),
  ]);
  const email = new Map((profs ?? []).map((p) => [p.id, p.email]));
  return (ss ?? []).map((s) => {
    const mine = (ms ?? []).filter((m) => m.session_id === s.id);
    const latencyMetric = s.kind === "live" ? "card_first_ms" : s.mode === "voice" ? "mock_voice_reply_ms" : "mock_turn_ms";
    const lat = latencyStat(mine.filter((m) => m.name === latencyMetric).map((m) => Number(m.value)));
    const u = (s.usage ?? {}) as Partial<Usage>;
    const myErrs = (errs ?? []).filter((e) => e.session_id === s.id);
    return {
      id: s.id as string,
      email: email.get(s.user_id) ?? "",
      kind: s.kind as string,
      mode: s.mode as string,
      status: s.status as string,
      startedAt: s.started_at as string,
      minutes: Math.round(((s.billable_seconds ?? 0) / 60) * 10) / 10,
      overageMin: Math.round(((s.overage_seconds ?? 0) / 60) * 10) / 10,
      latencyMetric,
      lat,
      llmTokens: (u.llm ?? []).reduce((a, x) => a + x.inputTokens + x.outputTokens, 0),
      sttSeconds: Math.round((u.stt ?? []).reduce((a, x) => a + x.seconds, 0)),
      sttNames: [...new Set((u.stt ?? []).map((x) => sttLabel(x.provider)))].join("、"),
      ttsChars: (u.tts ?? []).reduce((a, x) => a + x.chars, 0),
      costUsd: Number(s.est_cost_usd ?? 0),
      errors: myErrs.map((e) => `${e.source}：${e.message}`),
      metricCount: mine.length,
    };
  });
}

export async function latencyOverview(db: SupabaseClient, now = new Date()) {
  const since = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const { data } = await db.from("session_metrics").select("name,value,meta").gte("created_at", since).limit(20000);
  return summarizeLatency(data ?? []);
}

export async function waitlistOverview(db: SupabaseClient) {
  const { data } = await db.from("waitlist").select("id,user_id,plan_id,note,created_at").order("created_at", { ascending: false }).limit(500);
  const uids = [...new Set((data ?? []).map((w) => w.user_id))];
  const { data: profs } = uids.length ? await db.from("profiles").select("id,email").in("id", uids) : { data: [] as { id: string; email: string }[] };
  const email = new Map((profs ?? []).map((p) => [p.id, p.email]));
  return (data ?? []).map((w) => ({ ...w, email: email.get(w.user_id) ?? "" }));
}
