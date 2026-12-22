// 不需網路的文字向量：把斷詞結果雜湊到 256 維，再做 L2 正規化。
// 搭配題庫中由模型產生的「同義問法」使用，讓不同說法的問題也能比對到同一題。
import { tokens } from "./text";

export const EMBED_DIM = 256;

function hash(s: string): number {
  // FNV-1a 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function embed(text: string): number[] {
  const v = new Array<number>(EMBED_DIM).fill(0);
  for (const t of tokens(text)) {
    const h = hash(t);
    const idx = h % EMBED_DIM;
    const sign = (h >>> 16) & 1 ? 1 : -1;
    // 兩字詞的權重較高，較能代表語意
    const w = Array.from(t).length >= 2 ? 1.5 : 1;
    v[idx] += sign * w;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

export function cosine(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** pgvector 的文字格式 */
export function toPgVector(v: number[]): string {
  return `[${v.map((x) => x.toFixed(6)).join(",")}]`;
}

export function fromPgVector(s: string | number[] | null | undefined): number[] | null {
  if (!s) return null;
  if (Array.isArray(s)) return s;
  return s.replace(/^\[|\]$/g, "").split(",").map(Number);
}
