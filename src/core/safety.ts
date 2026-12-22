// 把防編造檢查套用到各種輸出：題庫擬答、提示卡、檢討報告的示範回答。
// 無論模型是假的還是 Claude，輸出都要經過這一層才會存進資料庫或推送到畫面。
import { buildCorpus, guardList, guardText, questionGaps, uniqueMissing, type Corpus, type GuardMode, type Violation } from "./guard";
import type { BankItem, CardFull, Report } from "./ai/schemas";
import type { JobContext } from "./ai/provider";
import { normalize, overlap, splitSentences } from "./text";

/** 允許出現的事實來源：履歷、使用者定稿答案、目標職缺的公司與職稱、題目本身 */
export function corpusFor(ctx: Pick<JobContext, "resumeText" | "finalizedAnswers" | "company" | "title">, extra: string[] = []): Corpus {
  return buildCorpus([ctx.resumeText, ...ctx.finalizedAnswers.map((f) => f.answer), ctx.company, ctx.title, ...extra]);
}

export function modeForCategory(category: BankItem["category"]): GuardMode {
  return category === "professional" ? "knowledge" : "personal";
}

/**
 * 題目本身的用詞：知識題可以直接引用；個人經歷題只能「提到」，不能當成自己的經歷（見 findViolations 的 soft）。
 */
function corporaFor(corpus: Corpus, question: string, mode: GuardMode): { hard: Corpus; soft?: Corpus } {
  return mode === "knowledge" ? { hard: buildCorpusPlus(corpus, question) } : { hard: corpus, soft: buildCorpus([question]) };
}

export function guardBankItem(item: BankItem, corpus: Corpus): { item: BankItem; violations: Violation[] } {
  const mode = modeForCategory(item.category);
  const { hard, soft } = corporaFor(corpus, item.text, mode);
  const d = guardText(item.draft, hard, mode, soft);
  const k = guardList(item.keyPoints, hard, mode, soft);
  const violations = [...d.violations, ...k.violations];
  const confidence = item.category === "professional" ? item.confidence ?? "medium" : item.confidence;
  const gaps = mode === "personal" ? questionGaps(item.text, corpus) : [];
  return {
    item: { ...item, draft: d.text, keyPoints: k.items, missingFacts: uniqueMissing([...item.missingFacts, ...gaps], violations), confidence },
    violations,
  };
}

function buildCorpusPlus(c: Corpus, extra: string): Corpus {
  const add = buildCorpus([extra]);
  return { text: c.text + "\n" + add.text, numbers: new Set([...c.numbers, ...add.numbers]) };
}

export function guardCard(card: CardFull, corpus: Corpus, question: string): { card: CardFull; violations: Violation[] } {
  const mode: GuardMode = card.isKnowledge ? "knowledge" : "personal";
  const { hard, soft } = corporaFor(corpus, question, mode);
  const f = guardText(card.firstLine, hard, mode, soft);
  const p = guardList(card.points, hard, mode, soft);
  const e = guardText(card.experience, corpus, "personal", buildCorpus([question]));
  const full = guardText(card.full, hard, mode, soft);
  const violations = [...f.violations, ...p.violations, ...e.violations, ...full.violations];
  const firstLine = f.text || (violations.length ? "（這題缺少可用的經歷素材，請用你自己的真實經驗回答）" : card.firstLine);
  return {
    card: {
      ...card,
      firstLine,
      points: p.items,
      experience: e.text,
      full: full.text,
      confidence: card.isKnowledge ? card.confidence ?? "medium" : card.confidence,
      missingFacts: uniqueMissing([...card.missingFacts, ...(mode === "personal" ? questionGaps(question, corpus) : [])], violations),
    },
    violations,
  };
}

/** 串流途中的提示卡：只留下通過檢查的句子。結尾才會有的欄位（缺少的事實等）等完整卡再補 */
export function guardPartialCard(partial: Partial<CardFull>, corpus: Corpus, question: string): Partial<CardFull> {
  // 還不知道是不是知識題時，用較嚴的個人經歷標準
  const mode: GuardMode = partial.isKnowledge ? "knowledge" : "personal";
  const { hard, soft } = corporaFor(corpus, question, mode);
  const out: Partial<CardFull> = {};
  if (partial.isKnowledge !== undefined) {
    out.isKnowledge = partial.isKnowledge;
    if (partial.confidence !== undefined) out.confidence = partial.isKnowledge ? partial.confidence ?? "medium" : partial.confidence;
  }
  if (partial.firstLine) out.firstLine = guardText(partial.firstLine, hard, mode, soft).text;
  if (partial.points) out.points = guardList(partial.points, hard, mode, soft).items;
  if (partial.experience) out.experience = guardText(partial.experience, corpus, "personal", buildCorpus([question])).text;
  if (partial.full) out.full = guardText(partial.full, hard, mode, soft).text;
  return out;
}

export function guardFirstLine(text: string, corpus: Corpus, question: string, knowledge: boolean): string {
  const mode: GuardMode = knowledge ? "knowledge" : "personal";
  const { hard, soft } = corporaFor(corpus, question, mode);
  const g = guardText(text, hard, mode, soft);
  return g.violations.length ? "" : g.text;
}

/**
 * 檢討報告：每條回饋的引文必須逐字出現在逐字稿中候選人說的話；找不到就換成最接近的原句。
 * 示範回答只能使用候選人提過或履歷中的事實。
 */
export function validateReport(report: Report, candidateTexts: string[], corpus: Corpus): { report: Report; fixedQuotes: number; violations: Violation[] } {
  const sentences = candidateTexts.flatMap((t) => splitSentences(t));
  const full = candidateTexts.join("\n");
  const answersCorpus = buildCorpusPlus(corpus, full);
  let fixedQuotes = 0;
  const violations: Violation[] = [];
  const perQuestion = report.perQuestion.map((q) => {
    let quote = q.quote;
    if (!quote || !full.includes(quote)) {
      const best = sentences.map((s) => ({ s, score: overlap(s, quote || q.question) + (normalize(s).includes(normalize(quote)) ? 1 : 0) })).sort((a, b) => b.score - a.score)[0];
      quote = best?.s ?? "";
      fixedQuotes++;
    }
    const r = guardText(q.rewrite, answersCorpus, "personal");
    violations.push(...r.violations);
    return { ...q, quote, rewrite: r.text };
  });
  const nextSteps = report.nextSteps.slice(0, 3);
  return { report: { ...report, perQuestion: perQuestion.filter((q) => q.quote), nextSteps }, fixedQuotes, violations };
}
