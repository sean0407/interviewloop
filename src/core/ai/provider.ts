// 模型服務的介面。每個工作一個方法；假實作與 Claude 轉接器都實作這個介面。
import type { LlmUsage } from "../pricing";
import type { Bank, CardFirst, CardFull, CodeHint, CodeLanguage, CodeSolution, Fit, JdParsed, MockTurn, Report, ResumeParsed } from "./schemas";

export type Lang = "zh" | "en";
export type JobCategory = "tech" | "marketing_sales" | "finance_legal" | "graduate";

/** 一份職缺的上下文：履歷與 JD 放在提示快取裡，同一場內重複使用 */
export type JobContext = {
  company: string;
  title: string;
  category: JobCategory;
  language: Lang;
  resumeText: string;
  jdText: string;
  finalizedAnswers: { question: string; answer: string }[];
};

export type Turn = { role: "interviewer" | "candidate"; text: string };

export type MockConfig = {
  type: "hr" | "manager" | "behavioral" | "professional" | "english";
  minutes: number;
  difficulty: "easy" | "normal" | "hard";
  style: "friendly" | "neutral" | "pressure";
  singleQuestion?: string | null;
};

export type Result<T> = { data: T; usage: LlmUsage[] };

export type LiveCardInput = {
  ctx: JobContext;
  question: string;
  previous: { question: string; answer: string }[]; // 本場先前的問答（追問時帶入）
  isFollowUp: boolean;
  codeProblem?: string | null; // 程式題模式下的當前題目
  bankHint?: { question: string; draft: string } | null; // 命中未定稿題目時的參考
};

export interface AIProvider {
  readonly name: string;
  parseResume(text: string): Promise<Result<ResumeParsed>>;
  parseJd(text: string, lang: Lang): Promise<Result<JdParsed>>;
  analyzeFit(ctx: JobContext, resume: ResumeParsed, jd: JdParsed): Promise<Result<Fit>>;
  generateBank(ctx: JobContext, resume: ResumeParsed, jd: JdParsed): Promise<Result<Bank>>;
  liveFirstLine(input: LiveCardInput): Promise<Result<CardFirst>>;
  /** onPartial：產生途中每多一段就回報目前已確定的內容（還沒經過防編造檢查，呼叫端要先檢查才能顯示） */
  liveCard(input: LiveCardInput, onPartial?: (partial: Partial<CardFull>) => void): Promise<Result<CardFull>>;
  codeHint(problem: string, lang: Lang): Promise<Result<CodeHint>>;
  codeSolution(problem: string, language: CodeLanguage): Promise<Result<CodeSolution>>;
  mockTurn(ctx: JobContext, config: MockConfig, turns: Turn[], plan: string[], elapsedSec: number): Promise<Result<MockTurn>>;
  report(ctx: JobContext, kind: "live" | "mock", turns: Turn[]): Promise<Result<Report>>;
}

/** 模型呼叫失敗。失敗前可能已經產生費用，usage 是這次呼叫已知或估算的用量 */
export class AICallError extends Error {
  constructor(message: string, readonly usage: LlmUsage[] = []) {
    super(message);
    this.name = "AICallError";
  }
}

export class AIUnavailableError extends AICallError {
  constructor(message = "模型服務暫時無法使用", usage: LlmUsage[] = []) {
    super(message, usage);
    this.name = "AIUnavailableError";
  }
}

export function usageFromError(e: unknown): LlmUsage[] {
  return e instanceof AICallError ? e.usage : [];
}

/** 呼叫模型並記下用量：成功與失敗都記。記錄失敗不影響結果，也不蓋掉模型的錯誤（錯誤由 record 自己留下紀錄） */
export async function tracked<T>(call: Promise<Result<T>>, record: (usage: LlmUsage[]) => unknown): Promise<T> {
  const save = async (usage: LlmUsage[]) => {
    if (!usage.length) return;
    try {
      await record(usage);
    } catch {
      // 使用者已經花了這次呼叫，不能因為記帳失敗就丟掉結果
    }
  };
  try {
    const r = await call;
    await save(r.usage);
    return r.data;
  } catch (e) {
    await save(usageFromError(e));
    throw e;
  }
}
