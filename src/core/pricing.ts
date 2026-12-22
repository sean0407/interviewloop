// 服務費用估算。計價方式對齊各服務的帳單：
// - Claude：依模型的每百萬輸入／輸出 token 計價，快取寫入與讀取另計
// - 語音辨識：依送出的音訊秒數計價（每條聲音各自計算）
// - 語音合成：依計費字元數計價（Azure 的漢字每字算 2 個字元）
// 單價於 2026-12-22 查自各服務官網；實際扣款以各服務後台的帳單為準。

/** 估算用的匯率；網站的花費上限用資料庫 app_settings.usd_to_twd（預設相同） */
export const USD_TO_TWD = 32;

/** assumed：查不到公開單價、用其他模型代估 */
export type ModelRate = { input: number; output: number; cacheWrite: number; cacheRead: number; assumed: boolean };

export const MODEL_RATES: Record<string, ModelRate> = {
  // 每百萬 token 的美元價格
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01, assumed: false },
  "claude-haiku-5-5:long": { input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05, assumed: false },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1, assumed: false },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2, assumed: false },
  fake: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, assumed: false },
};

/**
 * 有些模型的單次輸入超過門檻時整次改用較高單價。用量會依模型彙總，彙總後就看不出單次大小，
 * 所以在記錄當下就換成另一個計價名稱。
 */
const LONG_PROMPT_TOKENS: Record<string, number> = { "claude-haiku-5-5": 100_000 };
export function billedModel(model: string, promptTokens: number): string {
  return promptTokens > (LONG_PROMPT_TOKENS[model] ?? Number.POSITIVE_INFINITY) ? `${model}:long` : model;
}

// 每分鐘音訊的美元價格（串流、單聲道）；regularPerMinute 是促銷結束後的原價
export const STT_RATES: Record<string, { perMinute: number; regularPerMinute?: number; note: string }> = {
  deepgram: { perMinute: 0.0048, regularPerMinute: 0.0077, note: "Nova-3 串流單一語言（含 zh-TW），官網標示為促銷價" },
  "deepgram-multi": { perMinute: 0.0058, regularPerMinute: 0.0092, note: "Nova-3 串流多語言（不含 zh-TW），官網標示為促銷價" },
  speechmatics: { perMinute: 0.0133, note: "即時轉錄 Enhanced，約 US$0.80／小時；官網的 US$0.54 要同意資料用於訓練才有，本服務不同意" },
  fake: { perMinute: 0, note: "假實作" },
};

// 每百萬字元的美元價格
export const TTS_RATES: Record<string, { perMillionChars: number; note: string }> = {
  azure: { perMillionChars: 15, note: "Azure Neural TTS 標準語音，每月前 50 萬字元免費（未計入）" },
  fake: { perMillionChars: 0, note: "假實作" },
};

/** Azure 的計費字元數：漢字（含日文漢字、韓文漢字）每字算 2 個，其他算 1 個 */
export function azureBillableChars(text: string): number {
  let n = 0;
  for (const c of text) n += /\p{Script=Han}/u.test(c) ? 2 : 1;
  return n;
}

/** 粗估文字的 token 數：漢字等非 ASCII 每字 1 個，其他每 3 個字元 1 個。只在拿不到實際用量時使用 */
export function roughTokens(text: string): number {
  const wide = (text.match(/[^\x00-\x7f]/g) ?? []).length;
  return Math.ceil(wide + (text.length - wide) / 3);
}

export type LlmUsage = { model: string; inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number };
export type Usage = {
  llm: LlmUsage[];
  stt: { provider: string; seconds: number }[];
  tts: { provider: string; chars: number }[];
};

export function emptyUsage(): Usage {
  return { llm: [], stt: [], tts: [] };
}

export function mergeUsage(a: Usage, b: Partial<Usage>): Usage {
  return { llm: [...a.llm, ...(b.llm ?? [])], stt: [...a.stt, ...(b.stt ?? [])], tts: [...a.tts, ...(b.tts ?? [])] };
}

export type CostBreakdown = { llm: number; stt: number; tts: number; total: number; assumedRates: boolean };

export function estimateCost(u: Usage): CostBreakdown {
  let llm = 0;
  let assumed = false;
  for (const x of u.llm) {
    const known = MODEL_RATES[x.model];
    const r = known ?? MODEL_RATES["claude-sonnet-5-5"];
    assumed ||= !known || r.assumed;
    llm += (x.inputTokens * r.input + x.outputTokens * r.output + (x.cacheReadTokens ?? 0) * r.cacheRead + (x.cacheWriteTokens ?? 0) * r.cacheWrite) / 1_000_000;
  }
  let stt = 0;
  for (const x of u.stt) stt += (x.seconds / 60) * (STT_RATES[x.provider]?.perMinute ?? 0);
  let tts = 0;
  for (const x of u.tts) tts += (x.chars / 1_000_000) * (TTS_RATES[x.provider]?.perMillionChars ?? 0);
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return { llm: round(llm), stt: round(stt), tts: round(tts), total: round(llm + stt + tts), assumedRates: assumed };
}

/** 把用量彙總成每個模型／服務一筆，方便存進資料庫 */
export function summarizeUsage(u: Usage): Usage {
  const llm = new Map<string, LlmUsage>();
  for (const x of u.llm) {
    const cur = llm.get(x.model) ?? { model: x.model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    cur.inputTokens += x.inputTokens;
    cur.outputTokens += x.outputTokens;
    cur.cacheReadTokens = (cur.cacheReadTokens ?? 0) + (x.cacheReadTokens ?? 0);
    cur.cacheWriteTokens = (cur.cacheWriteTokens ?? 0) + (x.cacheWriteTokens ?? 0);
    llm.set(x.model, cur);
  }
  const stt = new Map<string, number>();
  for (const x of u.stt) stt.set(x.provider, (stt.get(x.provider) ?? 0) + x.seconds);
  const tts = new Map<string, number>();
  for (const x of u.tts) tts.set(x.provider, (tts.get(x.provider) ?? 0) + x.chars);
  return {
    llm: Array.from(llm.values()),
    stt: Array.from(stt.entries()).map(([provider, seconds]) => ({ provider, seconds: Math.round(seconds * 10) / 10 })),
    tts: Array.from(tts.entries()).map(([provider, chars]) => ({ provider, chars })),
  };
}
