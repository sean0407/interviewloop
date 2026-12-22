// 表達數據：由程式直接計算，不交給模型（每分鐘字數、贅字、最長停頓、單題回答長度）。
import { detectLanguage } from "./text";

export type Utterance = { speaker: "other" | "self"; text: string; tMs: number };

const ZH_FILLERS = ["嗯", "呃", "那個", "就是", "然後", "其實", "對對", "基本上", "這個"];
const EN_FILLERS = ["um", "uh", "like", "you know", "basically", "actually", "i mean", "sort of", "kind of"];

export type ExpressionStats = {
  unitsPerMinute: number; // 中文以字計、英文以詞計
  unitLabel: "字" | "詞";
  fillerCount: number;
  fillers: { word: string; count: number }[];
  longestPauseSec: number;
  answers: { question: string; length: number }[];
};

export function countUnits(text: string): number {
  const cjk = (text.match(/[㐀-鿿]/g) ?? []).length;
  const words = (text.replace(/[㐀-鿿]/g, " ").match(/[A-Za-z0-9']+/g) ?? []).length;
  return cjk + words;
}

export function countFillers(text: string, lang: "zh" | "en"): Map<string, number> {
  const m = new Map<string, number>();
  const lower = text.toLowerCase();
  const list = lang === "zh" ? ZH_FILLERS : EN_FILLERS;
  for (const f of list) {
    const re = lang === "zh" ? new RegExp(f, "g") : new RegExp(`\\b${f}\\b`, "g");
    const n = (lower.match(re) ?? []).length;
    if (n > 0) m.set(f, n);
  }
  return m;
}

export function expressionStats(utts: Utterance[], language?: "zh" | "en"): ExpressionStats {
  const self = utts.filter((u) => u.speaker === "self");
  const allSelf = self.map((u) => u.text).join(" ");
  const lang = language ?? detectLanguage(allSelf || "中");
  const units = countUnits(allSelf);
  // 說話時間：每段自己說的話到下一段任何人說話之間的時間，上限 90 秒
  let speakMs = 0;
  let longestPause = 0;
  for (let i = 0; i < utts.length; i++) {
    const u = utts[i];
    const next = utts[i + 1];
    if (u.speaker === "self") {
      const est = Math.max(1500, countUnits(u.text) * (lang === "zh" ? 250 : 400));
      const gap = next ? next.tMs - u.tMs : est;
      speakMs += Math.min(Math.max(gap, 0) || est, 90_000);
    }
    if (next) {
      const gap = (next.tMs - u.tMs) / 1000;
      const expected = countUnits(u.text) * (lang === "zh" ? 0.25 : 0.4);
      longestPause = Math.max(longestPause, Math.max(0, gap - expected));
    }
  }
  const fillers = countFillers(allSelf, lang);
  const answers: ExpressionStats["answers"] = [];
  let lastQ = "";
  for (const u of utts) {
    if (u.speaker === "other") lastQ = u.text;
    else {
      const prev = answers[answers.length - 1];
      if (prev && prev.question === lastQ) prev.length += countUnits(u.text);
      else answers.push({ question: lastQ, length: countUnits(u.text) });
    }
  }
  return {
    unitsPerMinute: speakMs > 0 ? Math.round((units / speakMs) * 60_000) : 0,
    unitLabel: lang === "zh" ? "字" : "詞",
    fillerCount: Array.from(fillers.values()).reduce((a, b) => a + b, 0),
    fillers: Array.from(fillers.entries()).map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count),
    longestPauseSec: Math.round(longestPause * 10) / 10,
    answers,
  };
}

/** 百分位數（0–100），樣本少時取最接近的排名 */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}
