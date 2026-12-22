// 模擬面試：出題計畫、每一輪的面試官回應、時間到收尾、結束時結算與產生報告。
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAI, tracked } from "../core/ai";
import type { MockConfig, Turn } from "../core/ai/provider";
import { getTts, type TtsVoice } from "../core/tts";
import { saveSessionUsage, endSession, recordMetric } from "./sessions";
import { generateReport } from "./report";
import { loadJobContext } from "./context";
import type { StoredReport } from "./report";

export const MOCK_TYPES = ["hr", "manager", "behavioral", "professional", "english"] as const;

const CATEGORY_BY_TYPE: Record<MockConfig["type"], string[]> = {
  hr: ["intro", "behavioral", "reverse"],
  manager: ["behavioral", "situational", "professional"],
  behavioral: ["behavioral", "situational"],
  professional: ["professional", "situational"],
  english: ["intro", "behavioral", "situational", "professional"],
};

const EN_GENERIC = [
  "Please briefly introduce yourself.",
  "Why are you interested in this role?",
  "Tell me about a challenge you faced at work and how you handled it.",
  "Describe a time you worked with a difficult teammate.",
  "What are you most proud of in your recent work?",
  "Where do you see yourself in three years?",
  "How do you prioritize when everything is urgent?",
  "Do you have any questions for us?",
];

export function questionCount(minutes: number): number {
  return Math.max(2, Math.min(8, Math.round(minutes / 4)));
}

/** 出題計畫：正式面試被問過的題目、上一場報告的弱點題優先，再依面試類型從題庫補足 */
export async function buildPlan(db: SupabaseClient, jobId: string, userId: string, config: MockConfig, language: "zh" | "en"): Promise<string[]> {
  if (config.singleQuestion) return [config.singleQuestion];
  const n = questionCount(config.minutes);
  const { data: qs } = await db.from("questions").select("text,category,origin,status,sort").eq("job_id", jobId).eq("user_id", userId).order("sort");
  const { data: last } = await db
    .from("sessions")
    .select("report")
    .eq("job_id", jobId)
    .eq("user_id", userId)
    .eq("status", "ended")
    .not("report", "is", null)
    .order("ended_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const weak = ((last?.report as StoredReport | null)?.ai?.nextSteps ?? []).map((s) => s.retryQuestion).filter(Boolean);
  const rows = qs ?? [];
  const english = config.type === "english" || language === "en";
  const isEn = (t: string) => !/[㐀-鿿]/.test(t);
  const pool = rows.filter((q) => !english || isEn(q.text));
  const cats = CATEGORY_BY_TYPE[config.type];
  const out: string[] = [];
  const add = (t: string) => {
    const s = t.trim();
    if (s && !out.includes(s) && out.length < n) out.push(s);
  };
  // 開場題（人資、主管、英文面試先自我介紹）
  if (["hr", "manager", "english"].includes(config.type)) {
    const intro = pool.find((q) => q.category === "intro");
    add(intro?.text ?? (english ? EN_GENERIC[0] : "請先簡單自我介紹。"));
  }
  for (const q of pool.filter((x) => x.origin === "live_asked")) add(q.text);
  for (const w of weak) if (!english || isEn(w)) add(w);
  for (const q of pool.filter((x) => cats.includes(x.category) && x.category !== "reverse" && x.category !== "intro")) add(q.text);
  for (const q of pool.filter((x) => x.category !== "reverse")) add(q.text);
  if (english) for (const g of EN_GENERIC.slice(1, -1)) add(g);
  return out;
}

export function voiceFor(language: "zh" | "en", style: MockConfig["style"]): TtsVoice {
  const male = style === "pressure";
  return language === "en" ? (male ? "en-male" : "en-female") : male ? "zh-male" : "zh-female";
}

type SessionRow = {
  id: string;
  user_id: string;
  job_id: string;
  kind: string;
  mode: "text" | "voice";
  language: "zh" | "en";
  status: string;
  config: Partial<MockConfig>;
  state: { plan?: string[]; max_seconds?: number; remaining_at_start?: number | null };
  started_at: string;
};

export type TurnResult = {
  reply: string;
  kind: "question" | "followup" | "probe" | "closing" | "end";
  done: boolean;
  audio?: { base64: string; mime: string };
  seq: number;
};

export function mockConfigOf(s: Pick<SessionRow, "config" | "state">): MockConfig {
  const c = s.config ?? {};
  const maxMin = Math.max(1, Math.floor((s.state?.max_seconds ?? 600) / 60));
  return {
    type: (MOCK_TYPES as readonly string[]).includes(c.type ?? "") ? (c.type as MockConfig["type"]) : "behavioral",
    minutes: Math.min(maxMin, c.minutes ?? 10),
    difficulty: c.difficulty ?? "normal",
    style: c.style ?? "neutral",
    singleQuestion: c.singleQuestion ?? null,
  };
}

async function nextSeq(db: SupabaseClient, sessionId: string): Promise<number> {
  const { data } = await db.from("transcript_segments").select("seq").eq("session_id", sessionId).order("seq", { ascending: false }).limit(1).maybeSingle();
  return (data?.seq ?? 0) + 1;
}

/** 一輪：記下使用者的回答 → 面試官回應（必要時合成語音）→ 時間到或面試官收尾就結束並產生報告 */
export async function runMockTurn(db: SupabaseClient, s: SessionRow, input: { answer?: string; end?: boolean }, now = Date.now()): Promise<TurnResult> {
  const t0 = Date.now();
  const config = mockConfigOf(s);
  const elapsed = Math.max(0, Math.floor((now - new Date(s.started_at).getTime()) / 1000));
  const tMs = elapsed * 1000;
  let seq = await nextSeq(db, s.id);
  const answer = (input.answer ?? "").trim().slice(0, 4000);
  if (answer) {
    await db.from("transcript_segments").insert({ session_id: s.id, user_id: s.user_id, seq: seq++, speaker: "self", text: answer, t_ms: tMs });
  }
  // 前端不送「結束」也一樣：超過本場上限 2 分鐘就由伺服器收尾（不靠模型或前端遵守時間）
  const hardStop = (s.state?.max_seconds ?? Number.POSITIVE_INFINITY) + 120;
  if (input.end || elapsed >= hardStop) {
    await finishMock(db, s, elapsed);
    return { reply: "", kind: "end", done: true, seq };
  }
  const { ctx } = await loadJobContext(db, s.job_id, s.user_id);
  const language = config.type === "english" ? "en" : s.language;
  let plan = s.state?.plan;
  if (!plan?.length) {
    plan = await buildPlan(db, s.job_id, s.user_id, config, language);
    await db.from("sessions").update({ state: { ...s.state, plan } }).eq("id", s.id);
  }
  const { data: segs } = await db.from("transcript_segments").select("speaker,text").eq("session_id", s.id).order("seq");
  const turns: Turn[] = (segs ?? []).map((g) => ({ role: g.speaker === "other" ? "interviewer" : "candidate", text: g.text }));
  const r = await tracked(getAI().mockTurn({ ...ctx, language }, config, turns, plan, elapsed), (llm) => saveSessionUsage(db, s.id, { llm }));
  const reply = r.reply;
  // 等模型的期間使用者可能已按結束：已結算的場次不再改計費秒數、不再加逐字稿
  const { data: still } = await db
    .from("sessions")
    .update({ last_active_at: new Date(now).toISOString(), billable_seconds: Math.min(elapsed, s.state?.max_seconds ?? elapsed) })
    .eq("id", s.id)
    .eq("status", "active")
    .select("id");
  if (!still?.length) return { reply: "", kind: "end", done: true, seq };
  await db.from("transcript_segments").insert({ session_id: s.id, user_id: s.user_id, seq: seq++, speaker: "other", text: reply, t_ms: tMs });

  let audio: TurnResult["audio"];
  if (s.mode === "voice") {
    const tts = await getTts().synthesize(reply, voiceFor(language, config.style));
    await saveSessionUsage(db, s.id, { tts: [{ provider: tts.provider, chars: tts.chars }] });
    audio = { base64: tts.audio.toString("base64"), mime: tts.mime };
  }
  await recordMetric(db, { sessionId: s.id, userId: s.user_id, name: "mock_turn_ms", value: Date.now() - t0, meta: { mode: s.mode, kind: r.kind } });

  const done = r.kind === "end";
  if (done) await finishMock(db, s, elapsed);
  return { reply, kind: r.kind, done, audio, seq };
}

async function finishMock(db: SupabaseClient, s: SessionRow, elapsed: number) {
  const billable = Math.min(elapsed, s.state?.max_seconds ?? elapsed);
  await db.from("sessions").update({ billable_seconds: billable }).eq("id", s.id).eq("status", "active");
  const r = await endSession(db, s.id, 0);
  if (!r.alreadyEnded) await generateReport(db, s.id);
}
