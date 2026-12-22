// 題庫比對：把題目與同義問法轉成向量，在記憶體中比對，命中定稿答案時不必呼叫模型。
import { cosine, embed } from "../embed";

export type BankQuestion = {
  id: string;
  text: string;
  status: "draft" | "finalized";
  draft: string;
  keyPoints: string[];
  category: string;
  confidence: "high" | "medium" | "low" | null;
  variants: string[];
};

export type BankMatch = { question: BankQuestion; similarity: number; matchedText: string };

// 門檻：高於 MATCH 視為同一題；介於 HINT 與 MATCH 之間只當生成時的參考
export const MATCH_THRESHOLD = 0.62;
export const HINT_THRESHOLD = 0.45;

export class BankIndex {
  private entries: { q: BankQuestion; text: string; vec: number[] }[] = [];

  constructor(questions: BankQuestion[]) {
    for (const q of questions) this.add(q);
  }

  add(q: BankQuestion) {
    for (const t of [q.text, ...q.variants]) {
      if (t.trim()) this.entries.push({ q, text: t, vec: embed(t) });
    }
  }

  get size() {
    return new Set(this.entries.map((e) => e.q.id)).size;
  }

  match(text: string): BankMatch | null {
    const v = embed(text);
    let best: BankMatch | null = null;
    for (const e of this.entries) {
      const s = cosine(v, e.vec);
      if (!best || s > best.similarity) best = { question: e.q, similarity: s, matchedText: e.text };
    }
    return best;
  }

  finalized(): BankQuestion[] {
    const seen = new Set<string>();
    return this.entries.filter((e) => e.q.status === "finalized" && !seen.has(e.q.id) && seen.add(e.q.id)).map((e) => e.q);
  }
}
