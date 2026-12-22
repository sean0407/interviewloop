// 模型呼叫失敗時，已經花掉的用量也要記下來。用本機假伺服器回傳官方格式，不連外。
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeAI, claudeReadProblem } from "../../src/core/ai/claude";
import { AICallError, AIUnavailableError, tracked, usageFromError } from "../../src/core/ai/provider";
import type { LlmUsage } from "../../src/core/pricing";
import { devLedger, guardAI, guardStt, guardTts } from "../../src/core/spend-guard";
import { SpendLedger } from "../../src/core/spend-ledger";
import type { SttProvider } from "../../src/core/stt/types";
import { AzureTts } from "../../src/core/tts";
import { UsageBuffer } from "../../src/core/usage-buffer";

const input = { ctx: { company: "A", title: "B", category: "tech" as const, language: "zh" as const, resumeText: "履歷內容機密", jdText: "職缺", finalizedAnswers: [] }, question: "為什麼？", previous: [], isFollowUp: false };
let server: http.Server;
let url = "";
let reply: (body: { stream?: boolean }, res: http.ServerResponse) => void;

beforeEach(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => reply(raw.startsWith("{") ? JSON.parse(raw) : {}, res));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));

const message = (text: string, stop = "end_turn") => (_b: unknown, res: http.ServerResponse) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", content: text ? [{ type: "text", text }] : [], stop_reason: stop, usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 50, cache_creation_input_tokens: 7 } }));
};
const send = (res: http.ServerResponse, type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
function begin(res: http.ServerResponse) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  send(res, "message_start", { message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 900, output_tokens: 1, cache_read_input_tokens: 30 } } });
  send(res, "content_block_start", { index: 0, content_block: { type: "text", text: "" } });
}
const fail = async (p: Promise<unknown>) => p.then(() => { throw new Error("應該要失敗"); }, (e: unknown) => e as Error);

describe("Claude 失敗時帶出用量", () => {
  it("回傳格式不對、被截斷、沒有內容：用量照帳單記，錯誤訊息不含模型輸出", async () => {
    const ai = new ClaudeAI("k", url);
    for (const [text, stop] of [["{\"firstLine\": \"履歷內容機密", "max_tokens"], ["{\"wrong\":1}", "end_turn"], ["", "refusal"]]) {
      reply = message(text, stop);
      const e = await fail(ai.liveFirstLine(input));
      expect(e).toBeInstanceOf(AICallError);
      expect(e).not.toBeInstanceOf(AIUnavailableError);
      expect(usageFromError(e)).toEqual([{ model: "claude-haiku-5-5", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 50, cacheWriteTokens: 7 }]);
      expect(e.message).not.toContain("機密");
    }
  });

  it("服務拒絕請求（沒有計費）不記用量", async () => {
    reply = (_b, res) => { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "bad" } })); };
    expect(usageFromError(await fail(new ClaudeAI("k", url).liveCard(input)))).toEqual([]);
  });

  it("串流中途斷線：輸入照回報，輸出以已收到的文字粗估", async () => {
    reply = (_b, res) => {
      begin(res);
      send(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: "一二三四五六七八九十" } });
      setTimeout(() => res.end(), 20);
    };
    const e = await fail(new ClaudeAI("k", url).liveCard(input));
    expect(e).toBeInstanceOf(AIUnavailableError);
    const [u] = usageFromError(e);
    expect(u).toMatchObject({ inputTokens: 900, cacheReadTokens: 30 });
    expect(u.outputTokens).toBeGreaterThanOrEqual(10);
  });

  it("串流完整送完但格式不對：用服務回報的輸出量", async () => {
    reply = (_b, res) => {
      begin(res);
      send(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: "{\"firstLine\":" } });
      send(res, "content_block_stop", { index: 0 });
      send(res, "message_delta", { delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { output_tokens: 1500 } });
      send(res, "message_stop", {});
      res.end();
    };
    expect(usageFromError(await fail(new ClaudeAI("k", url).liveCard(input)))[0]).toMatchObject({ inputTokens: 900, outputTokens: 1500 });
  });

  it("還沒回應就逾時：以送出的文字粗估輸入", async () => {
    reply = () => undefined;
    const e = await fail(new ClaudeAI("k", url, { firstMs: 60, idleMs: 60, totalMs: 500 }).liveCard(input));
    expect(e).toBeInstanceOf(AIUnavailableError);
    const [u] = usageFromError(e);
    expect(u.inputTokens).toBeGreaterThan(100);
    expect(u.outputTokens).toBe(0);
  });

  it("截圖讀題失敗也帶出用量", async () => {
    process.env.ANTHROPIC_API_KEY ||= "test-key";
    reply = message("不是 JSON");
    expect(usageFromError(await fail(claudeReadProblem(Buffer.from("x"), "image/png", url)))).toHaveLength(1);
  });
});

describe("重試與錯誤內容", () => {
  it("服務忙碌時重試一次；逾時或斷線不自動重送（前一次可能已計費）", async () => {
    let hits = 0;
    const ok = message("{\"firstLine\":\"好\"}");
    reply = (b, res) => { if (++hits === 1) { res.writeHead(529); res.end("{}"); } else ok(b, res); };
    expect((await new ClaudeAI("k", url).liveFirstLine(input)).usage).toHaveLength(1);
    expect(hits).toBe(2);
    hits = 0;
    reply = (_b, res) => { hits++; res.destroy(); };
    const e = await fail(new ClaudeAI("k", url).liveFirstLine(input));
    expect(hits).toBe(1);
    expect(usageFromError(e)[0].inputTokens).toBeGreaterThan(100);
  });

  it("根本連不上時不估用量", async () => {
    const port = Number(new URL(url).port);
    await new Promise<void>((r) => server.close(() => r()));
    const e = await fail(new ClaudeAI("k", `http://127.0.0.1:${port}`).liveFirstLine(input));
    expect(e).toBeInstanceOf(AIUnavailableError);
    expect(usageFromError(e)).toEqual([]);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  });

  it("服務回傳的錯誤原文不帶進錯誤訊息", async () => {
    reply = (_b, res) => { res.writeHead(400, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "履歷內容機密" } })); };
    const e = await fail(new ClaudeAI("k", url).liveCard(input));
    expect(e.message).toContain("400");
    expect(e.message).not.toContain("機密");
  });

  it("串流最後更新的輸入與快取數字要採用", async () => {
    reply = (_b, res) => {
      begin(res);
      send(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: "{" } });
      send(res, "content_block_stop", { index: 0 });
      send(res, "message_delta", { delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { output_tokens: 5, input_tokens: 950, cache_read_input_tokens: 40, cache_creation_input_tokens: null } });
      send(res, "message_stop", {});
      res.end();
    };
    expect(usageFromError(await fail(new ClaudeAI("k", url).liveCard(input)))[0]).toMatchObject({ inputTokens: 950, cacheReadTokens: 40, outputTokens: 5 });
  });
});

describe("記錄用量", () => {
  const usage: LlmUsage[] = [{ model: "fake", inputTokens: 1, outputTokens: 1 }];

  it("成功與失敗都只記一次；失敗時丟出原本的錯誤，即使記錄也失敗", async () => {
    const seen: LlmUsage[][] = [];
    expect(await tracked(Promise.resolve({ data: 1, usage }), (u) => seen.push(u))).toBe(1);
    const err = new AIUnavailableError("壞了", usage);
    await expect(tracked(Promise.reject(err), (u) => seen.push(u))).rejects.toBe(err);
    expect(seen).toEqual([usage, usage]);
    const broken = async () => { throw new Error("資料庫錯誤"); };
    await expect(tracked(Promise.reject(err), broken)).rejects.toBe(err);
    expect(await tracked(Promise.resolve({ data: 1, usage }), broken)).toBe(1); // 已付費的結果不能因為記帳失敗而作廢
  });
});

it("Azure 語音合成回報計費字元數（漢字算 2 個）", async () => {
  reply = (_b, res) => res.end(Buffer.alloc(10));
  expect((await new AzureTts("k", "eastasia", url).synthesize("你好 A", "zh-female")).chars).toBe(6);
});

describe("即時場次的用量暫存", () => {
  const u = (n: number): LlmUsage[] => [{ model: "fake", inputTokens: n, outputTokens: 0 }];
  function setup() {
    const saved: number[] = [];
    const ids: string[] = [];
    const lost: number[] = [];
    const state = { fail: false, gate: Promise.resolve() };
    const buf = new UsageBuffer(async (llm, id) => {
      ids.push(id);
      await state.gate;
      if (state.fail) throw new Error("資料庫錯誤");
      saved.push(...llm.map((x) => x.inputTokens));
    }, (llm) => lost.push(...llm.map((x) => x.inputTokens)));
    return { buf, saved, ids, lost, state };
  }

  it("寫入失敗時保留到下一次，用同一個識別碼重送，新的用量另成一批", async () => {
    const { buf, saved, ids, state } = setup();
    buf.add(u(1));
    state.fail = true;
    await buf.flush();
    buf.add(u(2));
    state.fail = false;
    await buf.flush();
    await buf.flush();
    expect(saved).toEqual([1, 2]);
    expect(ids).toHaveLength(3);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("寫入途中結算：每筆只算一次；結算後才回來的直接補記", async () => {
    const { buf, saved, state } = setup();
    let open = () => {};
    state.gate = new Promise((r) => (open = r));
    buf.add(u(1));
    const flushing = buf.flush();
    buf.add(u(2));
    const settling = buf.settle();
    buf.add(u(3));
    open();
    await Promise.all([flushing, settling]);
    await new Promise((r) => setTimeout(r, 0));
    expect(saved.sort()).toEqual([1, 2, 3]);
  });

  it("結算時仍寫不進去：交出用量數字供補帳", async () => {
    const { buf, lost, state } = setup();
    buf.add(u(7));
    state.fail = true;
    await buf.settle();
    expect(lost).toEqual([7]);
  });
});

describe("開發期間的花費保護", () => {
  const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "il-guard-")), "spend.json");
  const full = (l: SpendLedger, service: string) => l.reserve(service, "先前", 14.0605); // NT$449.94

  it("模型：先預扣、完成後改實際金額；到停止線就不送出", async () => {
    let hits = 0;
    reply = (b, res) => { hits++; message("{\"firstLine\":\"好\"}")(b, res); };
    const l = new SpendLedger(file());
    const ai = guardAI(new ClaudeAI("k", url), l);
    expect(ai.name).toBe("claude");
    await ai.liveFirstLine(input);
    expect(l.entries()).toHaveLength(1);
    expect(l.entries()[0]).toMatchObject({ service: "claude", what: "liveFirstLine" });
    expect(l.entries()[0].pending).toBeUndefined();
    expect(l.entries()[0].usd).toBeCloseTo(0.0002, 4);
    full(l, "claude");
    await expect(ai.liveFirstLine(input)).rejects.toThrow(/停止線/);
    expect(hits).toBe(1);
  });

  it("模型：斷線的呼叫保留預估金額，被拒絕的不計費", async () => {
    const l = new SpendLedger(file());
    const ai = guardAI(new ClaudeAI("k", url), l);
    reply = (_b, res) => res.destroy();
    await fail(ai.report(input.ctx, "mock", []));
    expect(l.entries()[0].usd).toBeCloseTo(0.15);
    reply = (_b, res) => { res.writeHead(401); res.end("{}"); };
    await fail(ai.report(input.ctx, "mock", []));
    expect(l.entries()[1].usd).toBe(0);
  });

  it("語音辨識：每 5 分鐘預扣一段，扣不到就停止送出並回報；結束後改成實際秒數", async () => {
    const l = new SpendLedger(file());
    let sec = 0;
    let closed = 0;
    const inner: SttProvider = { name: "deepgram", ratesKey: () => "deepgram", open: () => ({ write: () => void (sec += 200), close: () => void closed++, get audioSeconds() { return sec; } }) };
    const errors: string[] = [];
    const s = guardStt(inner, l).open({ language: "zh", channel: "other", handlers: { onFinal: () => {}, onError: (e) => errors.push(e.message) } });
    const b = Buffer.alloc(2);
    s.write(b);
    s.write(b);
    expect(l.entries()).toHaveLength(1);
    l.reserve("deepgram", "先前", 14.02); // 只剩不到一段
    s.write(b); // 400 秒：需要第二段
    s.write(b);
    expect(sec).toBe(400);
    await Promise.resolve();
    expect(errors.join()).toMatch(/停止線/);
    s.close();
    s.close();
    expect(closed).toBe(2);
    expect(l.entries()[0].usd).toBeCloseTo((300 / 60) * 0.0077, 5);
  });

  it("語音合成：到停止線就不送出", async () => {
    let hits = 0;
    reply = (_b, res) => { hits++; res.end(Buffer.alloc(10)); };
    const l = new SpendLedger(file());
    const tts = guardTts(new AzureTts("k", "eastasia", url), l);
    await tts.synthesize("你好", "zh-female");
    expect(l.entries()[0].usd).toBeCloseTo(0.00006, 6);
    l.reserve("azure", "先前", 14.0624);
    await expect(tts.synthesize("你好".repeat(50), "zh-female")).rejects.toThrow(/停止線/);
    expect(hits).toBe(1);
  });

  it("本機一定有帳本；正式環境不使用", () => {
    expect(devLedger()).not.toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    expect(devLedger()).toBeNull();
    vi.unstubAllEnvs();
  });
});
