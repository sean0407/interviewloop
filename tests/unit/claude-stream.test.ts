// Claude 串流轉接器：用本機假伺服器回傳官方格式的事件，不連外、不需金鑰。
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeAI } from "../../src/core/ai/claude";
import { AIUnavailableError } from "../../src/core/ai/provider";
import type { CardFull } from "../../src/core/ai/schemas";

const card: CardFull = { isKnowledge: false, confidence: null, firstLine: "先說結論。", points: ["一", "二"], experience: "", full: "第一句。第二句。", stallLine: "", missingFacts: [], translation: "", glossary: [] };
const input = { ctx: { company: "A", title: "B", category: "tech" as const, language: "zh" as const, resumeText: "履歷", jdText: "職缺", finalizedAnswers: [] }, question: "為什麼？", previous: [], isFollowUp: false };

let server: http.Server;
afterEach(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));

async function serve(handler: (body: Record<string, unknown>, res: http.ServerResponse) => void, timeouts?: { firstMs: number; idleMs: number; totalMs: number }) {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => handler(JSON.parse(raw), res));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return new ClaudeAI("test-key", `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeouts);
}

const send = (res: http.ServerResponse, type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
function begin(res: http.ServerResponse) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  send(res, "message_start", { message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
  send(res, "content_block_start", { index: 0, content_block: { type: "text", text: "" } });
}

describe("Claude 串流轉接器", () => {
  it("途中回報已確定的內容，結束時回傳完整結果與用量", async () => {
    let body: Record<string, unknown> = {};
    const ai = await serve((b, res) => {
      body = b;
      begin(res);
      const json = JSON.stringify(card);
      for (let i = 0; i < json.length; i += 3) send(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: json.slice(i, i + 3) } });
      send(res, "content_block_stop", { index: 0 });
      send(res, "message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } });
      send(res, "message_stop", {});
      res.end();
    });
    const seen: Partial<CardFull>[] = [];
    const r = await ai.liveCard(input, (p) => seen.push(p));
    expect(body.stream).toBe(true);
    expect(r.data).toEqual(card);
    expect(r.usage[0]).toMatchObject({ inputTokens: 100, outputTokens: 50 });
    expect(seen.some((p) => p.firstLine === card.firstLine && !p.full)).toBe(true);
    expect(seen.some((p) => p.full === "第一句。")).toBe(true);
  });

  it("串流中斷視為模型暫時無法使用", async () => {
    const ai = await serve((_b, res) => {
      begin(res);
      setTimeout(() => res.destroy(), 20);
    });
    await expect(ai.liveCard(input)).rejects.toBeInstanceOf(AIUnavailableError);
  });

  it("連線正常關閉但內容沒送完，也視為模型暫時無法使用", async () => {
    const ai = await serve((_b, res) => {
      begin(res);
      send(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: JSON.stringify(card).slice(0, 60) } });
      res.end();
    });
    await expect(ai.liveCard(input)).rejects.toBeInstanceOf(AIUnavailableError);
  });

  it("開始出字後停住不動會逾時，不會一直等", async () => {
    const ai = await serve((_b, res) => begin(res), { firstMs: 5_000, idleMs: 100, totalMs: 5_000 });
    const t0 = Date.now();
    await expect(ai.liveCard(input)).rejects.toBeInstanceOf(AIUnavailableError);
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it("一直有在出字時，超過停頓上限的長卡仍會完成", async () => {
    const ai = await serve((_b, res) => {
      begin(res);
      const json = JSON.stringify(card);
      const size = Math.ceil(json.length / 10);
      let i = 0;
      const t = setInterval(() => {
        if (i < json.length) {
          send(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: json.slice(i, i + size) } });
          i += size;
          return;
        }
        clearInterval(t);
        send(res, "content_block_stop", { index: 0 });
        send(res, "message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } });
        send(res, "message_stop", {});
        res.end();
      }, 60);
    }, { firstMs: 300, idleMs: 300, totalMs: 5_000 });
    expect((await ai.liveCard(input)).data).toEqual(card);
  });

  it("服務回錯誤視為模型暫時無法使用", async () => {
    const ai = await serve((_b, res) => {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "bad" } }));
    });
    await expect(ai.liveCard(input)).rejects.toBeInstanceOf(AIUnavailableError);
  });
});
