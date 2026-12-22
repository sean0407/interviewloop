// T2–T6 真實服務實測的費用估算。數量是計畫值，單價來自 pricing.ts；語音辨識用原價，不用促銷價。
import { MODELS } from "./ai/claude";
import { estimateCost, STT_RATES, USD_TO_TWD, type LlmUsage } from "./pricing";

const FAST = MODELS.fast;
const SMART = MODELS.smart;
const llm = (model: string, inputTokens: number, outputTokens: number): LlmUsage => ({ model, inputTokens, outputTokens });

type Item = { task: string; what: string; times: number; llm?: LlmUsage[]; sttMinutes?: number; ttsChars?: number };

/** 每次的 token 數以虛構履歷（約 3 千字）加職缺描述估，不計快取折扣，偏高估 */
export const COST_PLAN: Item[] = [
  { task: "T2", what: "連線測試", times: 20, llm: [llm(FAST, 1_500, 200), llm(SMART, 1_500, 800)], sttMinutes: 0.2, ttsChars: 40 },
  { task: "T3", what: "語音辨識兩家各測：中文、英文、夾雜、噪音的錄音", times: 1, sttMinutes: 120 },
  { task: "T4", what: "即時協助：每題一次快速第一行、一次完整提示", times: 200, llm: [llm(FAST, 6_000, 100), llm(SMART, 6_000, 1_000)] },
  { task: "T4", what: "即時協助場次的語音（對方與自己兩條聲音）", times: 8, sttMinutes: 40 },
  { task: "T5", what: "四組虛構履歷的解析、契合度、題庫，各跑 2 次", times: 8, llm: [llm(SMART, 5_000, 3_000), llm(SMART, 3_000, 1_500), llm(SMART, 8_000, 2_500), llm(SMART, 10_000, 14_000)] },
  { task: "T5", what: "模擬面試每場 10 輪（語音）", times: 12, llm: Array.from({ length: 10 }, () => llm(FAST, 8_000, 200)), sttMinutes: 15, ttsChars: 4_000 },
  { task: "T5", what: "檢討報告", times: 12, llm: [llm(SMART, 12_000, 6_000)] },
  { task: "T5", what: "程式題與截圖讀題", times: 20, llm: [llm(SMART, 3_000, 1_500), llm(SMART, 2_000, 2_500), llm(SMART, 2_500, 800)] },
  { task: "T6", what: "Mac 版走通：場次的語音", times: 3, sttMinutes: 30 },
];

export type PlanRow = { service: string; usd: number; twd: number; assumed: boolean };

/** 每個服務各自的總額。兩家語音辨識都以承擔全部音訊計，因為選定前不知道會是哪一家 */
export function planTotals(plan: Item[] = COST_PLAN): PlanRow[] {
  let claude = 0;
  let assumed = false;
  let azure = 0;
  let minutes = 0;
  for (const i of plan) {
    const c = estimateCost({ llm: i.llm ?? [], stt: [], tts: i.ttsChars ? [{ provider: "azure", chars: i.ttsChars }] : [] });
    assumed ||= c.assumedRates;
    claude += c.llm * i.times;
    azure += c.tts * i.times;
    minutes += (i.sttMinutes ?? 0) * i.times;
  }
  const stt = (k: string) => minutes * (STT_RATES[k].regularPerMinute ?? STT_RATES[k].perMinute);
  return Object.entries({ claude, deepgram: stt("deepgram"), speechmatics: stt("speechmatics"), azure }).map(([service, usd]) => ({ service, usd, twd: usd * USD_TO_TWD, assumed: service === "claude" && assumed }));
}
