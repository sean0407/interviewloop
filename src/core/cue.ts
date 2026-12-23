// 面試中大字的排版規則：哪一段標成螢光黃、字要多大。準備頁的預覽與正式面試共用。
import { splitSentences } from "./text";

/** 看起來的寬度：中日韓字算 2，英數與半形標點算 1 */
export function visualWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += /[　-鿿豈-﫿＀-￯]/.test(ch) ? 2 : 1;
  return w;
}

export function cueSize(text: string): "short" | "mid" | "long" {
  const w = visualWidth(text);
  return w <= 60 ? "short" : w <= 110 ? "mid" : "long";
}

/** 標出最後一個子句（通常是結果）；只有一個子句時整句標出。數字裡的逗號和冒號（1,200、9:30）不當成分隔 */
export function splitCue(text: string): [string, string] {
  const parts = text.split(/(?<=[，；：])|(?<=[,;:])(?=\s)/);
  if (parts.length < 2) return ["", text];
  let tail = parts.pop()!;
  // 太短的最後一段（例如「對。」）往前併，標記才有意義
  while (parts.length && visualWidth(tail.trim()) < 8) tail = parts.pop()! + tail;
  return [parts.join(""), tail];
}

/** 題目命中時畫面會出現的第一行與重點（即時提示引擎也用這個） */
export function cueFromAnswer(answer: string, keyPoints: string[]): { firstLine: string; points: string[] } {
  const sents = splitSentences(answer);
  return { firstLine: sents[0] ?? answer, points: keyPoints.length ? keyPoints : sents.slice(1, 5) };
}
