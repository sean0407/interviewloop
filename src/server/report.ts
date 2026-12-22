// 檢討報告：模擬面試與正式面試共用。分數與回饋由模型產生（以評分表與結構化輸出），
// 表達數據由程式計算；引文必須出自逐字稿，示範回答經防編造檢查。
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAI, tracked } from "../core/ai";
import type { Turn } from "../core/ai/provider";
import { expressionStats, percentile, type Utterance } from "../core/metrics";
import { corpusFor, validateReport } from "../core/safety";
import { loadJobContext } from "./context";
import { saveSessionUsage } from "./sessions";
import { logError } from "./admin";
import { loadPlans, loadProfile } from "./plans";

export type StoredReport = Awaited<ReturnType<typeof buildReport>>;

async function buildReport(db: SupabaseClient, sessionId: string) {
  const { data: s } = await db.from("sessions").select("*").eq("id", sessionId).single();
  if (!s) throw new Error("找不到場次");
  const { ctx } = await loadJobContext(db, s.job_id, s.user_id);
  const { data: segs } = await db.from("transcript_segments").select("seq,speaker,text,t_ms").eq("session_id", sessionId).order("seq");
  const utts: Utterance[] = (segs ?? []).map((x) => ({ speaker: x.speaker, text: x.text, tMs: x.t_ms }));
  const turns: Turn[] = utts.map((u) => ({ role: u.speaker === "other" ? "interviewer" : "candidate", text: u.text }));
  const candidate = utts.filter((u) => u.speaker === "self").map((u) => u.text);

  let ai = null;
  let limited = false;
  const quota = candidate.length ? await fullReportAllowed(db, s.user_id) : { allowed: true, counted: false };
  if (!quota.allowed) limited = true;
  else if (candidate.length) {
    let r;
    try {
      r = await tracked(getAI().report(ctx, s.kind, turns), (llm) => saveSessionUsage(db, sessionId, { llm }));
    } catch (e) {
      // 模型失敗：退回這次用掉的完整報告次數，重試時還能產生完整報告
      if (quota.counted) await db.rpc("refund_full_report", { p_user: s.user_id });
      throw e;
    }
    const v = validateReport(r, candidate, corpusFor(ctx));
    ai = v.report;
  }
  const stats = expressionStats(utts, s.language);

  let live = null;
  if (s.kind === "live") {
    const { data: cards } = await db.from("prompt_cards").select("question,source,question_id,latency_first_ms,trigger").eq("session_id", sessionId).order("seq");
    const lat = (cards ?? []).map((c) => c.latency_first_ms).filter((x): x is number => x != null);
    live = {
      asked: (cards ?? []).filter((c) => c.trigger !== "code").map((c) => ({ question: c.question, source: c.source, questionId: c.question_id })),
      finalizedHits: (cards ?? []).filter((c) => c.source === "finalized").length,
      generated: (cards ?? []).filter((c) => ["generated", "knowledge"].includes(c.source)).length,
      latencyP50: percentile(lat, 50),
      latencyP95: percentile(lat, 95),
    };
  }
  return { generatedAt: new Date().toISOString(), ai, stats, live, empty: candidate.length === 0, limited };
}

/** 方案的完整報告次數（免費方案 1 份）：用完後的報告只有表達數據與題目清單，不呼叫模型 */
async function fullReportAllowed(db: SupabaseClient, userId: string): Promise<{ allowed: boolean; counted: boolean }> {
  const p = await loadProfile(db, userId); // 方案到期時先降回免費並重設次數；查詢失敗會丟錯，報告標成失敗、可重試
  if (!p) return { allowed: false, counted: false };
  const plans = await loadPlans(db);
  const limit = (plans[p.plan_id] ?? plans.free)?.full_report_limit;
  if (limit == null) return { allowed: true, counted: false };
  if ((p.full_reports_used ?? 0) >= limit) return { allowed: false, counted: false };
  const { data: used, error } = await db.rpc("use_full_report", { p_user: userId });
  if (error || used == null) throw error ?? new Error("無法記錄完整報告次數");
  if (Number(used) > limit) {
    await db.rpc("refund_full_report", { p_user: userId });
    return { allowed: false, counted: false };
  }
  return { allowed: true, counted: true };
}

const REPORT_STALE_MS = 5 * 60_000;

export async function generateReport(db: SupabaseClient, sessionId: string): Promise<void> {
  const t0 = Date.now();
  // 以單一條件式更新搶下產生報告的權利：同一場只會有一個請求在產生（重複按結束、多個程序同時呼叫都不會重複呼叫模型）。
  // 卡在「產生中」超過 5 分鐘（例如伺服器中途重新啟動）才允許重來。
  const staleBefore = new Date(t0 - REPORT_STALE_MS).toISOString();
  const { data: lock } = await db
    .from("sessions")
    .update({ report_status: "generating", report_started_at: new Date(t0).toISOString() })
    .eq("id", sessionId)
    .or(`report_status.in.(none,error),and(report_status.eq.generating,report_started_at.lt."${staleBefore}"),and(report_status.eq.generating,report_started_at.is.null)`)
    .select("id");
  if (!lock?.length) return;
  try {
    const report = await buildReport(db, sessionId);
    await db.from("sessions").update({ report, report_status: "ready" }).eq("id", sessionId);
    const { data: s } = await db.from("sessions").select("user_id").eq("id", sessionId).single();
    if (s) await db.from("session_metrics").insert({ session_id: sessionId, user_id: s.user_id, name: "report_ms", value: Date.now() - t0 });
  } catch (e) {
    await db.from("sessions").update({ report_status: "error" }).eq("id", sessionId);
    await logError({ sessionId, source: "report", message: (e as Error).message });
  }
}
