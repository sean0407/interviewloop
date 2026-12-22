// 即時協助的核心：接收逐字稿 → 判斷問題 → 題庫比對 → 必要時呼叫模型 → 產生提示卡。
// 不碰資料庫與網路連線，所有輸出都透過 emit 送出，方便單元測試與在伺服器中重用。
import { randomUUID } from "node:crypto";
import { detectQuestion } from "../detector";
import { AIUnavailableError, tracked, type AIProvider, type JobContext, type Result } from "../ai/provider";
import type { CardFull, CodeHint, CodeLanguage } from "../ai/schemas";
import { corpusFor, guardCard, guardFirstLine, guardPartialCard } from "../safety";
import type { Corpus } from "../guard";
import { splitSentences } from "../text";
import { BankIndex, HINT_THRESHOLD, MATCH_THRESHOLD, type BankQuestion } from "./bank";
import type { LlmUsage } from "../pricing";

export type Speaker = "other" | "self";
export type CardSource = "finalized" | "draft" | "generated" | "knowledge" | "code" | "unavailable";
export type Trigger = "auto" | "manual" | "typed" | "code";

export type CardContent = Partial<CardFull> & {
  firstLine: string;
  matchedQuestion?: string;
  similarity?: number;
  code?: { problem: string; hint: CodeHint | null; solutions: Partial<Record<CodeLanguage, { code: string; note: string }>> };
  finalizedList?: { question: string; answer: string }[];
  error?: string;
};

export type Card = {
  id: string;
  seq: number;
  question: string;
  trigger: Trigger;
  source: CardSource;
  questionId: string | null;
  content: CardContent;
  status: "partial" | "complete";
  latencyFirstMs: number | null;
  latencyFullMs: number | null;
};

export type Segment = { seq: number; speaker: Speaker; text: string; tMs: number };

export type EngineEvent =
  | { type: "transcript"; seg: Segment }
  | { type: "card"; card: Card }
  | { type: "status"; stt: "ok" | "down"; ai: "ok" | "down"; paused: boolean; auto: boolean }
  | { type: "usage"; llm: LlmUsage[] }
  | { type: "question_detected"; text: string; isFollowUp: boolean }
  | { type: "error"; source: string; message: string };

export type EngineOptions = {
  ai: AIProvider;
  ctx: JobContext;
  bank: BankQuestion[];
  emit: (e: EngineEvent) => void;
  now?: () => number;
  startSeq?: number;
  startCardSeq?: number;
};

export const AI_RETRY_MS = 5_000;

export class LiveEngine {
  private ai: AIProvider;
  private ctx: JobContext;
  private bank: BankIndex;
  private corpus: Corpus;
  private emit: (e: EngineEvent) => void;
  private now: () => number;
  private seq: number;
  private cardSeq: number;
  private startedAt: number;
  readonly segments: Segment[] = [];
  readonly cards: Card[] = [];
  readonly qa: { question: string; answer: string }[] = [];
  private lastOther: { text: string; endWall: number } | null = null;
  private pendingOther: string[] = [];
  codeProblem: string | null = null;
  paused = false;
  auto = true;
  faults = { stt: false, ai: false };
  sttDown = false;
  aiDown = false;
  private aiRetryAt = 0;
  private aiCalls = 0;
  private lastOkCall = 0;

  constructor(o: EngineOptions) {
    this.ai = o.ai;
    this.ctx = o.ctx;
    this.bank = new BankIndex(o.bank);
    this.corpus = corpusFor(o.ctx);
    this.emit = o.emit;
    this.now = o.now ?? Date.now;
    this.seq = o.startSeq ?? 0;
    this.cardSeq = o.startCardSeq ?? 0;
    this.startedAt = this.now();
  }

  status() {
    this.emit({ type: "status", stt: this.sttDown || this.faults.stt ? "down" : "ok", ai: this.aiDown || this.faults.ai ? "down" : "ok", paused: this.paused, auto: this.auto });
  }

  setSttDown(down: boolean) {
    if (this.sttDown !== down) {
      this.sttDown = down;
      this.status();
    }
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.status();
  }

  setAuto(a: boolean) {
    this.auto = a;
    this.status();
  }

  /** 加入新的定稿題目（例如場次中使用者剛定稿） */
  addBankQuestion(q: BankQuestion) {
    this.bank.add(q);
  }

  /** 一句完整的話。endWall 是這句話說完的實際時間（毫秒），用來量測延遲 */
  onFinal(speaker: Speaker, text: string, endWall = this.now()): void {
    const clean = text.trim();
    if (!clean) return;
    const seg: Segment = { seq: ++this.seq, speaker, text: clean, tMs: endWall - this.startedAt };
    this.segments.push(seg);
    this.emit({ type: "transcript", seg });
    if (speaker === "self") {
      const last = this.qa[this.qa.length - 1];
      if (last) last.answer = last.answer ? `${last.answer} ${clean}` : clean;
      this.pendingOther = [];
      return;
    }
    this.lastOther = { text: clean, endWall };
    this.pendingOther.push(clean);
    if (this.paused || !this.auto) return;
    const d = detectQuestion(clean);
    if (!d.isQuestion) return;
    // 面試官常把問題分成好幾句說，把同一輪還沒觸發的句子合併
    const question = this.pendingOther.slice(-3).join(" ");
    this.pendingOther = [];
    this.emit({ type: "question_detected", text: question, isFollowUp: d.isFollowUp });
    void this.handleQuestion(question, "auto", endWall, d.isFollowUp);
  }

  /** 手動觸發：用對方最近說的話 */
  manualTrigger(): boolean {
    const text = this.pendingOther.length ? this.pendingOther.slice(-3).join(" ") : this.lastOther?.text;
    if (!text) return false;
    this.pendingOther = [];
    void this.handleQuestion(text, "manual", this.now(), detectQuestion(text).isFollowUp);
    return true;
  }

  /** 使用者打字輸入問題（語音辨識失效時的降級路徑） */
  typedQuestion(text: string): void {
    const t = text.trim();
    if (!t) return;
    void this.handleQuestion(t, "typed", this.now(), detectQuestion(t).isFollowUp);
  }

  private newCard(question: string, trigger: Trigger, source: CardSource, content: CardContent, questionId: string | null = null): Card {
    return { id: randomUUID(), seq: ++this.cardSeq, question, trigger, source, questionId, content, status: "partial", latencyFirstMs: null, latencyFullMs: null };
  }

  private push(card: Card) {
    const idx = this.cards.findIndex((c) => c.id === card.id);
    if (idx >= 0) this.cards[idx] = card;
    else this.cards.push(card);
    this.emit({ type: "card", card: { ...card, content: { ...card.content } } });
  }

  finalizedList(): { question: string; answer: string }[] {
    return this.bank.finalized().map((q) => ({ question: q.text, answer: q.draft }));
  }

  /** 模型出錯後隔幾秒就再試，不因為一次逾時讓整場都沒有提示 */
  private aiAvailable(): boolean {
    return !this.faults.ai && (!this.aiDown || this.now() >= this.aiRetryAt);
  }

  /** 呼叫模型：成功或失敗都回報用量 */
  private ask<T>(call: Promise<Result<T>>): Promise<T> {
    return tracked(call, (llm) => this.emit({ type: "usage", llm }));
  }

  /** 較早送出的題目晚失敗時，如果更晚送出的題目已經成功，代表服務正常，不標成中斷 */
  private aiFailed(call: number) {
    if (call > this.lastOkCall) this.setAiDown(true);
  }

  private setAiDown(down: boolean) {
    if (down) this.aiRetryAt = this.now() + AI_RETRY_MS;
    if (this.aiDown === down) return;
    this.aiDown = down;
    this.status();
  }

  async handleQuestion(question: string, trigger: Trigger, t0: number, isFollowUp: boolean): Promise<Card> {
    const previous = this.qa.slice(-3);
    this.qa.push({ question, answer: "" });
    // 防編造檢查的「題目用詞」包含前幾題：追問的提示會引用上一題（例如「接續上一題『每秒十萬筆…』」）
    const guardQuestion = [...previous.map((p) => p.question), question].join("\n");
    const match = this.bank.match(question);
    const sim = match?.similarity ?? 0;
    // 追問通常很短，要比較高的相似度才算命中
    const threshold = isFollowUp ? MATCH_THRESHOLD + 0.1 : MATCH_THRESHOLD;

    if (match && sim >= threshold && match.question.draft.trim()) {
      const q = match.question;
      const sents = splitSentences(q.draft);
      const card = this.newCard(question, trigger, q.status === "finalized" ? "finalized" : "draft", {
        firstLine: sents[0] ?? q.draft,
        points: q.keyPoints.length ? q.keyPoints : sents.slice(1, 5),
        full: q.draft,
        experience: "",
        confidence: q.confidence,
        isKnowledge: q.category === "professional",
        matchedQuestion: q.text,
        similarity: Math.round(sim * 100) / 100,
      }, q.id);
      card.status = "complete";
      card.latencyFirstMs = card.latencyFullMs = Math.max(0, this.now() - t0);
      this.push(card);
      return card;
    }

    if (!this.aiAvailable()) return this.unavailableCard(question, trigger, t0, "模型服務暫時無法使用");

    const input = {
      ctx: this.ctx,
      question,
      previous,
      isFollowUp,
      codeProblem: this.codeProblem,
      bankHint: match && sim >= HINT_THRESHOLD ? { question: match.question.text, draft: match.question.draft } : null,
    };
    const card = this.newCard(question, trigger, "generated", { firstLine: "" });
    let firstShown = false;
    let lastRaw = "";
    let lastPartial = "";
    const call = ++this.aiCalls;
    // 第一行顯示後只能往後接完整，不能換成別的句子，避免使用者唸到一半變掉
    const extendsShown = (line: string | undefined) => !firstShown || Boolean(line && line.length > card.content.firstLine.length && line.startsWith(card.content.firstLine));
    // 逐句顯示：每一句先通過防編造檢查才送出
    const onPartial = (p: Partial<CardFull>) => {
      if (card.status === "complete") return;
      const raw = JSON.stringify(p);
      if (raw === lastRaw) return; // 大多數片段還沒湊成新的一句，不必重跑檢查
      lastRaw = raw;
      const g = guardPartialCard(p, this.corpus, guardQuestion);
      if (!g.firstLine || !extendsShown(g.firstLine)) delete g.firstLine;
      if (!firstShown && !g.firstLine && !g.points?.length && !g.full) return; // 還沒有任何可以唸的內容
      const key = JSON.stringify(g);
      if (key === lastPartial) return;
      lastPartial = key;
      if (g.firstLine) {
        firstShown = true;
        card.latencyFirstMs ??= Math.max(0, this.now() - t0);
      }
      if (g.isKnowledge) card.source = "knowledge";
      card.content = { ...card.content, ...g };
      this.push(card);
    };
    const first = this.ask(this.ai.liveFirstLine(input))
      .then((r) => {
        const line = guardFirstLine(r.firstLine, this.corpus, guardQuestion, false);
        if (line && !firstShown && card.status !== "complete") {
          firstShown = true;
          card.content = { ...card.content, firstLine: line };
          card.latencyFirstMs ??= Math.max(0, this.now() - t0);
          this.push(card);
        }
      })
      .catch(() => undefined);
    try {
      const full = await this.ask(this.ai.liveCard(input, onPartial));
      const g = guardCard(full, this.corpus, guardQuestion);
      if (g.violations.length) this.emit({ type: "error", source: "guard", message: `移除 ${g.violations.length} 處找不到出處的內容` });
      // 完整卡已經有可用的第一行就不等快速模型；第一行沒通過檢查時才等它補上
      if (!firstShown && !guardPartialCard(full, this.corpus, guardQuestion).firstLine) await first;
      card.source = this.codeProblem && full.isKnowledge && /複雜度|complexity|快|faster/i.test(question) ? "code" : g.card.isKnowledge ? "knowledge" : "generated";
      card.content = { ...card.content, ...g.card, firstLine: extendsShown(g.card.firstLine) ? g.card.firstLine : card.content.firstLine };
      if (card.latencyFirstMs == null) card.latencyFirstMs = Math.max(0, this.now() - t0);
      card.latencyFullMs = Math.max(0, this.now() - t0);
      card.status = "complete";
      this.lastOkCall = Math.max(this.lastOkCall, call);
      this.setAiDown(false);
      this.push(card);
      return card;
    } catch (e) {
      if (e instanceof AIUnavailableError) this.aiFailed(call);
      this.emit({ type: "error", source: "ai", message: (e as Error).message });
      return this.unavailableCard(question, trigger, t0, (e as Error).message, card);
    }
  }

  private unavailableCard(question: string, trigger: Trigger, t0: number, reason: string, existing?: Card): Card {
    const card = existing ?? this.newCard(question, trigger, "unavailable", { firstLine: "" });
    card.source = "unavailable";
    card.content = {
      ...card.content,
      firstLine: card.content.firstLine || "模型暫時無法產生提示。下面是你的定稿答案，可以直接參考。",
      finalizedList: this.finalizedList(),
      error: reason,
    };
    card.status = "complete";
    card.latencyFirstMs ??= Math.max(0, this.now() - t0);
    card.latencyFullMs = Math.max(0, this.now() - t0);
    this.push(card);
    return card;
  }

  /** 程式題：使用者貼上題目（或截圖讀出的文字）後產生提示卡 */
  async codeProblemCard(problem: string, language: CodeLanguage): Promise<Card> {
    const t0 = this.now();
    this.codeProblem = problem.trim();
    const card = this.newCard(this.codeProblem.split(/\n/)[0].slice(0, 80), "code", "code", {
      firstLine: "",
      code: { problem: this.codeProblem, hint: null, solutions: {} },
    });
    if (!this.aiAvailable()) return this.unavailableCard(card.question, "code", t0, "模型服務暫時無法使用", card);
    try {
      const h = await this.ask(this.ai.codeHint(this.codeProblem, this.ctx.language));
      card.content = { ...card.content, firstLine: h.testing, confidence: h.confidence, code: { problem: this.codeProblem, hint: h, solutions: {} } };
      card.latencyFirstMs = Math.max(0, this.now() - t0);
      this.push(card);
      await this.codeSolution(card.id, language);
      return this.cards.find((c) => c.id === card.id)!;
    } catch (e) {
      this.emit({ type: "error", source: "ai", message: (e as Error).message });
      return this.unavailableCard(card.question, "code", t0, (e as Error).message, card);
    }
  }

  /** 展開或切換程式語言時才產生該語言的完整程式碼 */
  async codeSolution(cardId: string, language: CodeLanguage): Promise<Card | null> {
    const card = this.cards.find((c) => c.id === cardId);
    if (!card?.content.code) return null;
    if (!card.content.code.solutions[language]) {
      if (!this.aiAvailable()) {
        card.content.code.solutions[language] = { code: "", note: "模型服務暫時無法使用" };
      } else {
        const t0 = this.now();
        const s = await this.ask(this.ai.codeSolution(card.content.code.problem, language));
        card.content.code.solutions[language] = { code: s.code, note: s.note };
        if (card.latencyFullMs == null) card.latencyFullMs = (card.latencyFirstMs ?? 0) + Math.max(0, this.now() - t0);
      }
    }
    card.status = "complete";
    this.push(card);
    return card;
  }

  clearCodeProblem() {
    this.codeProblem = null;
  }
}
