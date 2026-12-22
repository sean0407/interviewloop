// Claude 轉接器：以官方 SDK 呼叫，結構化輸出以 zod 定義，履歷與 JD 的上下文開提示快取。
// 這個檔案在第一個 goal 沒有金鑰，從未實際連線過；第二個 goal 才實測。
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { billedModel, roughTokens, type LlmUsage } from "../pricing";
import { AICallError, AIUnavailableError, usageFromError, type AIProvider, type JobContext, type Lang, type LiveCardInput, type MockConfig, type Result, type Turn } from "./provider";
import { parsePartialJson } from "./partial-json";
import * as P from "./prompts";
import { Bank, CardFirst, CardFull, CodeHint, CodeSolution, Fit, JdParsed, MockTurn, ProblemRead, Report, ResumeParsed, type CodeLanguage } from "./schemas";

export const MODELS = {
  fast: process.env.CLAUDE_FAST_MODEL || "claude-haiku-5-5",
  smart: process.env.CLAUDE_SMART_MODEL || "claude-sonnet-5-5",
};

type System = Anthropic.TextBlockParam[];

type TokenCounts = { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };

function usageOf(model: string, u: TokenCounts | undefined): LlmUsage[] {
  if (!u) return [];
  const inputTokens = u.input_tokens ?? 0;
  const cacheReadTokens = u.cache_read_input_tokens ?? 0;
  const cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
  return [{ model: billedModel(model, inputTokens + cacheReadTokens + cacheWriteTokens), inputTokens, outputTokens: u.output_tokens ?? 0, cacheReadTokens, cacheWriteTokens }];
}

/** 沒等到回應就逾時或斷線：服務端可能已經處理並計費，拿不到實際數字，以送出的文字粗估輸入 */
function lostUsage(model: string, e: unknown, sent: () => string, imageTokens = 0): LlmUsage[] {
  if (!(e instanceof Anthropic.APIConnectionError) || neverSent(e)) return [];
  return usageOf(model, { input_tokens: roughTokens(sent()) + imageTokens });
}

/** 根本沒連上（找不到主機、拒絕連線）：請求沒有送出，不計費 */
function neverSent(e: unknown): boolean {
  for (let x = e as { cause?: unknown; code?: string } | undefined, i = 0; x && i < 5; x = x.cause as typeof x, i++) {
    if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(x.code ?? "")) return true;
  }
  return false;
}

/** 一張圖片的輸入量上限（官方以圖片尺寸計算，這裡取偏高的固定值） */
const IMAGE_TOKENS = 4_800;

/** 估算用的送出文字；圖片不算進去（base64 長度和 token 數無關） */
function sentText(system: System | string, content: Anthropic.MessageParam["content"]): string {
  const blocks = typeof content === "string" ? [content] : content.map((b) => (b.type === "text" ? b.text : ""));
  return [...(typeof system === "string" ? [system] : system.map((b) => b.text)), ...blocks].join("\n");
}

/** 取出文字並驗證格式；內容不合格時丟出的錯誤帶著這次的用量 */
function parsed<T>(msg: Anthropic.Message, format: { parse: (s: string) => T }, usage: LlmUsage[]): T {
  const text = msg.content.find((b) => b.type === "text")?.text;
  if (!text) throw new AICallError(`模型沒有回傳可解析的結果（stop_reason=${msg.stop_reason}）`, usage);
  try {
    return format.parse(text);
  } catch {
    // 不附上原文：內容可能含履歷，錯誤訊息會進紀錄
    throw new AICallError(`模型回傳的格式不對（stop_reason=${msg.stop_reason}）`, usage);
  }
}

/** 逐句串流的逾時：等第一個字、兩段文字之間的停頓、整張卡的總時間 */
const LIVE_CARD_TIMEOUTS = { firstMs: 20_000, idleMs: 10_000, totalMs: 45_000 };

/** 服務端或連線的錯誤轉成「模型暫時無法使用」，其他錯誤原樣丟出。不附服務回傳的原文：可能引用送出的內容 */
function toUnavailable(e: unknown, usage: LlmUsage[]): unknown {
  if (!(e instanceof Anthropic.APIError)) return e;
  const why = e.status ? [e.status, e.type, e.requestID && `request_id: ${e.requestID}`].filter(Boolean).join("，") : e instanceof Anthropic.APIConnectionTimeoutError ? "等候逾時" : "連線中斷";
  return Object.assign(new AIUnavailableError(`Claude 服務錯誤：${why}`, usage), { busy: e.status === 429 || (e.status ?? 0) >= 500 });
}

const BUSY_RETRY_MS = 500;

/**
 * 服務明確回覆忙碌時重試一次（這種請求不計費）。
 * 不用 SDK 的自動重試：它連逾時也會重送，前一次可能已經計費，卻拿不到用量。
 */
async function retryBusy<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (!(e as { busy?: boolean }).busy || usageFromError(e).length) throw e;
    await new Promise((r) => setTimeout(r, BUSY_RETRY_MS));
    return run();
  }
}

/** 網址與授權都明確指定：不沿用環境裡的 ANTHROPIC_BASE_URL、ANTHROPIC_AUTH_TOKEN，避免把金鑰送到別的閘道。也不受 ANTHROPIC_LOG 影響：除錯紀錄會含履歷內容 */
export function claudeClient(apiKey: string, timeout: number, baseURL = "https://api.anthropic.com") {
  return new Anthropic({ apiKey, authToken: null, baseURL, maxRetries: 0, timeout, logLevel: "off" });
}

export class ClaudeAI implements AIProvider {
  readonly name = "claude";
  private client: Anthropic;

  constructor(apiKey = process.env.ANTHROPIC_API_KEY, baseURL?: string, private liveTimeouts = LIVE_CARD_TIMEOUTS) {
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY 未設定");
    this.client = claudeClient(apiKey, 60_000, baseURL);
  }

  /** 固定的規則＋職缺上下文，最後一個區塊開快取 */
  private system(ctx: JobContext | null, task: string): System {
    const blocks: System = [{ type: "text", text: P.RULES_ZH }];
    if (ctx) blocks.push({ type: "text", text: P.contextBlock(ctx), cache_control: { type: "ephemeral" } });
    blocks.push({ type: "text", text: task });
    return blocks;
  }

  private call<S extends z.ZodType>(opts: Parameters<ClaudeAI["callOnce"]>[0] & { schema: S }): Promise<Result<z.infer<S>>> {
    return retryBusy(() => this.callOnce(opts)) as Promise<Result<z.infer<S>>>;
  }

  private async callOnce<S extends z.ZodType>(opts: {
    model: string;
    schema: S;
    system: System;
    content: Anthropic.MessageParam["content"];
    maxTokens: number;
    timeoutMs?: number;
  }): Promise<Result<z.infer<S>>> {
    const format = zodOutputFormat(opts.schema);
    let msg: Anthropic.Message;
    try {
      // 不用 messages.parse：它在格式不對時直接丟錯，拿不到已經計費的用量
      msg = await this.client.messages.create(
        {
          model: opts.model,
          max_tokens: opts.maxTokens,
          system: opts.system,
          messages: [{ role: "user", content: opts.content }],
          output_config: { format },
        },
        { timeout: opts.timeoutMs ?? 60_000 },
      );
    } catch (e) {
      throw toUnavailable(e, lostUsage(opts.model, e, () => sentText(opts.system, opts.content)));
    }
    const usage = usageOf(opts.model, msg.usage);
    return { data: parsed(msg, format, usage) as z.infer<S>, usage };
  }

  parseResume(text: string) {
    return this.call({ model: MODELS.smart, schema: ResumeParsed, system: this.system(null, "把以下履歷解析成結構化資料，只能使用原文內容，不要補寫。"), content: text, maxTokens: 4000 });
  }

  parseJd(text: string, lang: Lang) {
    return this.call({
      model: MODELS.smart,
      schema: JdParsed,
      system: this.system(null, `把以下職缺描述拆成職責、必要條件、加分條件。輸出語言：${lang === "en" ? "英文" : "繁體中文"}，盡量保留原文。`),
      content: text,
      maxTokens: 2000,
    });
  }

  analyzeFit(ctx: JobContext, resume: ResumeParsed, jd: JdParsed) {
    return this.call({
      model: MODELS.smart,
      schema: Fit,
      system: this.system(ctx, "產出契合度摘要：summary、matched（條件與履歷中的對應證據原文）、gaps（對不上的缺口）、likelyProbes（面試中最可能被追問的 3–5 個點）。"),
      content: `結構化履歷：${JSON.stringify(resume)}\n結構化 JD：${JSON.stringify(jd)}`,
      maxTokens: 3000,
    });
  }

  generateBank(ctx: JobContext, resume: ResumeParsed, jd: JdParsed) {
    return this.call({
      model: MODELS.smart,
      schema: Bank,
      system: this.system(ctx, P.BANK_TASK),
      content: `結構化履歷：${JSON.stringify(resume)}\n結構化 JD：${JSON.stringify(jd)}`,
      maxTokens: 16000,
      timeoutMs: 120_000,
    });
  }

  private liveContent(input: LiveCardInput): string {
    const prev = input.previous.slice(-3).map((p) => `面試官：${p.question}\n使用者：${p.answer || "（未記錄）"}`).join("\n");
    return [
      prev ? `本場先前的問答：\n${prev}` : "",
      input.codeProblem ? `目前的程式題：\n${input.codeProblem}` : "",
      input.bankHint ? `題庫中相近的題目（未定稿，僅供參考）：${input.bankHint.question}\n擬答：${input.bankHint.draft}` : "",
      `${input.isFollowUp ? "（這是追問）" : ""}面試官的問題：${input.question}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  liveFirstLine(input: LiveCardInput) {
    return this.call({ model: MODELS.fast, schema: CardFirst, system: this.system(input.ctx, P.LIVE_FIRST_TASK), content: this.liveContent(input), maxTokens: 200, timeoutMs: 8_000 });
  }

  /** 逐句串流：每收到一段就解析目前的 JSON，交給引擎檢查後顯示 */
  liveCard(input: LiveCardInput, onPartial?: (partial: Partial<CardFull>) => void): Promise<Result<CardFull>> {
    return retryBusy(() => this.liveCardOnce(input, onPartial));
  }

  private async liveCardOnce(input: LiveCardInput, onPartial?: (partial: Partial<CardFull>) => void): Promise<Result<CardFull>> {
    const model = MODELS.smart;
    const system = this.system(input.ctx, P.LIVE_FULL_TASK);
    const content = this.liveContent(input);
    const stream = this.client.messages.stream(
      {
        model,
        max_tokens: 1500,
        system,
        messages: [{ role: "user", content }],
        output_config: { format: zodOutputFormat(CardFull) },
      },
      { timeout: this.liveTimeouts.firstMs },
    );
    if (onPartial) stream.on("text", (_delta, snapshot) => onPartial(parsePartialJson(snapshot) as Partial<CardFull>));
    // SDK 的 timeout 只管等到開始回應；開始後卡住要自己中斷。還在出字就不中斷，因為使用者正在看
    const abort = () => stream.abort();
    const total = setTimeout(abort, this.liveTimeouts.totalMs);
    let idle = setTimeout(abort, this.liveTimeouts.firstMs);
    let finished = false;
    let counts: TokenCounts | undefined;
    let written = "";
    stream.on("text", (_delta, snapshot) => (written = snapshot));
    stream.on("streamEvent", (ev) => {
      clearTimeout(idle);
      if (ev.type === "message_start") counts = { ...ev.message.usage };
      if (ev.type === "message_delta") counts = { ...counts, ...Object.fromEntries(Object.entries(ev.usage).filter(([, v]) => v != null)) };
      if (ev.type === "message_stop") finished = true;
      else idle = setTimeout(abort, this.liveTimeouts.idleMs);
    });
    try {
      const msg = await stream.finalMessage();
      if (!msg.parsed_output) throw new Error("沒有內容");
      return { data: msg.parsed_output, usage: usageOf(model, msg.usage) };
    } catch (e) {
      // 中斷時服務端還沒回報輸出量，以已經收到的文字粗估；連回應都還沒開始就中斷，則粗估輸入
      const usage = counts
        ? usageOf(model, { ...counts, output_tokens: Math.max(counts.output_tokens ?? 0, finished ? 0 : roughTokens(written)) })
        : e instanceof Anthropic.APIUserAbortError
          ? usageOf(model, { input_tokens: roughTokens(sentText(system, content)) })
          : lostUsage(model, e, () => sentText(system, content));
      if (e instanceof Anthropic.APIError) throw toUnavailable(e, usage);
      // 連線正常關閉但內容沒送完，SDK 丟的不是 APIError
      if (!finished) throw new AIUnavailableError("Claude 服務錯誤：回應中途中斷", usage);
      throw new AICallError("模型回傳的格式不對", usage);
    } finally {
      clearTimeout(total);
      clearTimeout(idle);
    }
  }

  codeHint(problem: string, lang: Lang) {
    return this.call({
      model: MODELS.smart,
      schema: CodeHint,
      system: this.system(null, `${P.CODE_HINT_TASK}\n說明語言：${lang === "en" ? "英文" : "繁體中文"}。`),
      content: problem,
      maxTokens: 2000,
      timeoutMs: 20_000,
    });
  }

  codeSolution(problem: string, language: CodeLanguage) {
    return this.call({
      model: MODELS.smart,
      schema: CodeSolution,
      system: this.system(null, `${P.CODE_SOLUTION_TASK}\n程式語言：${language}。`),
      content: problem,
      maxTokens: 3000,
      timeoutMs: 30_000,
    });
  }

  mockTurn(ctx: JobContext, config: MockConfig, turns: Turn[], plan: string[], elapsedSec: number) {
    const history = turns.map((t) => `${t.role === "interviewer" ? "面試官" : "候選人"}：${t.text}`).join("\n");
    return this.call({
      model: MODELS.fast,
      schema: MockTurn,
      system: this.system(ctx, P.mockSystem(config, ctx.language)),
      content: `預計要問的題目（依序）：\n${plan.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n\n已進行 ${Math.round(elapsedSec / 60)} 分鐘。\n\n對話紀錄：\n${history || "（尚未開始，請開場並問第一題）"}`,
      maxTokens: 600,
      timeoutMs: 10_000,
    });
  }

  report(ctx: JobContext, kind: "live" | "mock", turns: Turn[]) {
    const transcript = turns.map((t) => `${t.role === "interviewer" ? "面試官" : "候選人"}：${t.text}`).join("\n");
    return this.call({
      model: MODELS.smart,
      schema: Report,
      system: this.system(ctx, `${P.REPORT_RUBRIC}\n\n${P.REPORT_TASK}`),
      content: `場次類型：${kind === "live" ? "正式面試" : "模擬面試"}\n逐字稿：\n${transcript}`,
      maxTokens: 8000,
      timeoutMs: 60_000,
    });
  }
}

/** 截圖讀題：以 Claude 的圖片輸入辨識題目文字 */
export function claudeReadProblem(image: Buffer, mime: string, baseURL?: string) {
  return retryBusy(() => readProblemOnce(image, mime, baseURL));
}

async function readProblemOnce(image: Buffer, mime: string, baseURL?: string): Promise<Result<z.infer<typeof ProblemRead>>> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY 未設定");
  const client = claudeClient(apiKey, 20_000, baseURL);
  const format = zodOutputFormat(ProblemRead);
  const media = (["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime) ? mime : "image/png") as "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  let msg: Anthropic.Message;
  try {
    msg = await client.messages.create({
      model: MODELS.smart,
      max_tokens: 2000,
      system: P.READ_PROBLEM_TASK,
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: media, data: image.toString("base64") } }, { type: "text", text: "請轉成文字。" }] }],
      output_config: { format },
    });
  } catch (e) {
    throw toUnavailable(e, lostUsage(MODELS.smart, e, () => P.READ_PROBLEM_TASK, IMAGE_TOKENS));
  }
  const usage = usageOf(MODELS.smart, msg.usage);
  return { data: parsed(msg, format, usage), usage };
}
