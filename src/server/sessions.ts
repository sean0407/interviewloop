// 場次的建立、計時、結算。所有額度與花費判斷都在伺服器端。
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decideSession } from "./plans";
import { estimateCost, summarizeUsage, type Usage, type LlmUsage } from "../core/pricing";
import { RECORDING_RETENTION_DAYS } from "./retention";
import { logError } from "./admin";

export type StartRequest = {
  userId: string;
  jobId: string;
  kind: "live" | "mock";
  mode?: "text" | "voice";
  language?: "zh" | "en";
  config?: Record<string, unknown>;
};

export type StartResult =
  | { ok: true; sessionId: string; remainingSeconds: number | null; maxSessionSeconds: number; endedPrevious: string[] }
  | { ok: false; reason: string; message: string; endedPrevious?: string[] };

const MAX_CONFIG_CHARS = 4000;

export async function startSession(db: SupabaseClient, req: StartRequest, now = new Date()): Promise<StartResult> {
  const { data: job } = await db.from("jobs").select("id,language").eq("id", req.jobId).eq("user_id", req.userId).maybeSingle();
  if (!job) return { ok: false, reason: "not_found", message: "找不到這個目標職缺" };
  if (JSON.stringify(req.config ?? {}).length > MAX_CONFIG_CHARS) return { ok: false, reason: "bad_request", message: "場次設定太大" };
  // 先判斷額度：不能開新的一場時，進行中的那一場（例如另一個分頁）不受影響
  let d = await decideSession(db, req.userId, req.kind, now);
  if (!d.ok) return { ok: false, reason: d.reason, message: d.message };
  // 每人每種場次同時只能有一場：開新的一場時，先結算還在進行中的同類型場次
  const { data: actives } = await db.from("sessions").select("id").eq("user_id", req.userId).eq("kind", req.kind).eq("status", "active");
  const endedPrevious: string[] = [];
  for (const a of actives ?? []) {
    const r = await endSession(db, a.id, 0);
    if (!r.alreadyEnded) endedPrevious.push(a.id);
  }
  if (endedPrevious.length) {
    // 舊的一場結算後重新計算剩餘額度（開場時的剩餘額度要扣掉舊的一場）
    d = await decideSession(db, req.userId, req.kind, now);
    if (!d.ok) return { ok: false, reason: d.reason, message: `${d.message}（原本進行中的那一場已結束並結算）`, endedPrevious };
  }
  const { data, error } = await db
    .from("sessions")
    .insert({
      user_id: req.userId,
      job_id: req.jobId,
      kind: req.kind,
      mode: req.mode ?? "text",
      language: req.language ?? job.language,
      config: req.config ?? {},
      state: { remaining_at_start: d.remainingSeconds, max_seconds: d.maxSessionSeconds },
      started_at: now.toISOString(),
    })
    .select("id")
    .single();
  if (error) {
    // 兩個請求同時開場：資料庫的唯一索引只讓一場成立
    if (error.code === "23505") return { ok: false, reason: "already_active", message: "已經有一場正在進行，請回到那個視窗或稍後再試" };
    throw error;
  }
  return { ok: true, sessionId: data.id, remainingSeconds: d.remainingSeconds, maxSessionSeconds: d.maxSessionSeconds, endedPrevious };
}

/** 場次進行中定期呼叫：累加計費秒數（不檢查額度，進行中的場次不會被中斷）。回傳場次目前的狀態。 */
export async function tickSession(db: SupabaseClient, sessionId: string, seconds: number): Promise<string> {
  const { data, error } = await db.rpc("tick_session", { p_id: sessionId, p_seconds: Math.max(0, Math.round(seconds)) });
  if (error) throw error;
  return String(data);
}

/** 把一批用量接到場次上，並加上這批的估算成本（原子操作，多個程序同時寫不會互相覆蓋）。
 * 失敗會重試；同一個 batchId 只入帳一次，所以回應遺失後重送也不會重複 */
export async function addSessionUsage(db: SupabaseClient, sessionId: string, add: Partial<Usage>, batchId: string = randomUUID()) {
  const batch = summarizeUsage({ llm: add.llm ?? [], stt: add.stt ?? [], tts: add.tts ?? [] });
  if (!batch.llm.length && !batch.stt.length && !batch.tts.length) return;
  await retryWrite(async () => {
    const { error } = await db.rpc("add_session_usage", { p_id: sessionId, p_llm: batch.llm, p_stt: batch.stt, p_tts: batch.tts, p_cost: estimateCost(batch).total, p_batch: batchId });
    if (error) throw error;
  });
}

const WRITE_RETRY_MS = [200, 1000];

async function retryWrite(write: () => Promise<void>) {
  for (let i = 0; ; i++) {
    try {
      return await write();
    } catch (e) {
      if (i >= WRITE_RETRY_MS.length) throw e;
      await new Promise((r) => setTimeout(r, WRITE_RETRY_MS[i]));
    }
  }
}

/** 重試後仍寫不進去：把用量數字留在伺服器紀錄與錯誤紀錄，之後能人工補帳（只有數字與服務名稱，沒有內容） */
export async function reportLostUsage(where: { sessionId?: string; userId?: string }, usage: Partial<Usage>, e: unknown) {
  const message = `用量未入帳：${JSON.stringify(usage)}（${(e as Error).message}）`;
  console.error("[billing]", where.sessionId ?? where.userId ?? "", message);
  await logError({ ...where, source: "billing", message });
}

/** 記場次用量；寫不進去只留紀錄，不讓使用者失去已經拿到的結果 */
export async function saveSessionUsage(db: SupabaseClient, sessionId: string, add: Partial<Usage>) {
  await addSessionUsage(db, sessionId, add).catch((e) => reportLostUsage({ sessionId }, add, e));
}

/** 結束場次：結算用量、超出額度的部分記為欠額。結束與扣額度在資料庫的同一個交易裡完成。 */
export async function endSession(db: SupabaseClient, sessionId: string, extraSeconds = 0): Promise<{ alreadyEnded: boolean }> {
  // 最後一段不足一個計時週期的時間先以原子操作加上
  if (extraSeconds > 0) await tickSession(db, sessionId, extraSeconds);
  const { data, error } = await db.rpc("end_session", { p_id: sessionId, p_retention_days: RECORDING_RETENTION_DAYS });
  if (error) throw error;
  return { alreadyEnded: data !== true };
}

export async function recordMetric(db: SupabaseClient, m: { sessionId: string; userId: string; name: string; value: number; meta?: Record<string, unknown> }) {
  await db.from("session_metrics").insert({ session_id: m.sessionId, user_id: m.userId, name: m.name, value: m.value, meta: m.meta ?? {} });
}

/** 場次以外的用量（題庫、解析）也計入當月花費。寫入失敗只記錯誤，不影響使用者的操作結果 */
export async function recordUsageEvent(db: SupabaseClient, userId: string, kind: string, llm: LlmUsage[]) {
  if (!llm.length) return;
  const usage = summarizeUsage({ llm, stt: [], tts: [] });
  const row = { batch_id: randomUUID(), user_id: userId, kind, usage, est_cost_usd: estimateCost(usage).total };
  await retryWrite(async () => {
    const { error } = await db.from("usage_events").insert(row);
    if (error && error.code !== "23505") throw error; // 23505：前一次其實已寫入
  }).catch((e) => reportLostUsage({ userId }, usage, e));
}

/**
 * 結束被遺忘的場次（關掉分頁、電腦睡眠）：超過時間沒有活動就結算。
 * 即時協助：即時伺服器在主控端斷線 5 分鐘後會自己結束；這裡處理伺服器重新啟動等漏網情況（10 分鐘）。
 * 模擬面試：15 分鐘沒有新的一輪。
 * 回傳被結束的場次 id，由呼叫端決定何時產生報告。
 */
export async function endStaleSessions(db: SupabaseClient, userId: string, now = new Date()): Promise<string[]> {
  const { data } = await db.from("sessions").select("id,kind,started_at,last_active_at").eq("user_id", userId).eq("status", "active");
  const ended: string[] = [];
  for (const s of data ?? []) {
    const last = new Date(s.last_active_at ?? s.started_at).getTime();
    const limit = s.kind === "live" ? 10 * 60_000 : 15 * 60_000;
    if (now.getTime() - last < limit) continue;
    const r = await endSession(db, s.id, 0);
    if (!r.alreadyEnded) ended.push(s.id);
  }
  return ended;
}
