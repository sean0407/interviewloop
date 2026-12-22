// 金鑰檢查、連線測試、花費帳本與費用估算：全部用本機假伺服器與假金鑰，不連外、不花錢。
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { claudeClient } from "../../src/core/ai/claude";
import { planTotals } from "../../src/core/cost-plan";
import { checkAzure, checkClaude, checkGoogle, checkStt, deepgramFor, openaiFor, wavPcm } from "../../src/core/service-check";
import { readKeyFiles } from "../../src/core/key-file";
import { checkKeys, formatKeys, onlyFileKeys, redact } from "../../src/core/service-keys";
import { SPEND_STOP_TWD, SpendCapError, SpendLedger } from "../../src/core/spend-ledger";
import { fakeWav } from "../../src/core/tts";

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));

async function web(handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void) {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => handler(req, raw, res));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function socket(onConnect: (ws: import("ws").WebSocket, req: http.IncomingMessage) => void) {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((r) => wss.on("listening", () => r()));
  wss.on("connection", onConnect);
  closers.push(() => { wss.clients.forEach((c) => c.terminate()); wss.close(); });
  return `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
}

const SECRET = "sk-fake-DO-NOT-PRINT-123456";
const pcm = wavPcm(fakeWav(300));

describe("金鑰檢查", () => {
  it("只回報有或沒有，不輸出內容；空白視為沒有", () => {
    const list = checkKeys({ ANTHROPIC_API_KEY: SECRET, DEEPGRAM_API_KEY: "  ", AZURE_SPEECH_REGION: "eastasia" });
    const text = formatKeys(list);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("eastasia");
    expect(list.find((s) => s.id === "claude")!.ready).toBe(true);
    expect(list.find((s) => s.id === "deepgram")!.ready).toBe(false);
    expect(list.find((s) => s.id === "azure")!.ready).toBe(false);
    expect(text).toMatch(/還缺 4 項/);
  });

  it("npm run keys 的指令本身也不會印出內容，缺金鑰時結束碼不是 0", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "il-keys-"));
    fs.writeFileSync(path.join(dir, ".env.local"), `ANTHROPIC_API_KEY=${SECRET}\n`);
    const root = process.cwd();
    let out = "";
    let code = 0;
    try {
      out = execFileSync(path.join(root, "node_modules/.bin/tsx"), [path.join(root, "scripts/keys.ts")], { cwd: dir, encoding: "utf8" });
    } catch (e) {
      const err = e as { stdout: string; stderr: string; status: number };
      out = err.stdout + err.stderr;
      code = err.status;
    }
    expect(out).toContain("ANTHROPIC_API_KEY：有");
    expect(out).toContain("DEEPGRAM_API_KEY：沒有");
    expect(out).not.toContain(SECRET);
    expect(code).toBe(1);
  });

  it("錯誤訊息裡的金鑰會被遮掉，包含網址編碼後的樣子", () => {
    const env = { ANTHROPIC_API_KEY: SECRET, AZURE_SPEECH_KEY: "a+b/c==9" };
    const out = redact(`bad key ${SECRET} at ?k=${encodeURIComponent("a+b/c==9")} (a+b/c==9)`, env);
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain("a+b/c==9");
    expect(out).not.toContain(encodeURIComponent("a+b/c==9"));
  });
});

describe("花費帳本", () => {
  const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "il-spend-")), "sub", "spend.json");

  it("各服務分開累計；預扣就算數，碰到停止線就擋下來", () => {
    const l = new SpendLedger(tempFile());
    const id = l.reserve("claude", "測試", 13); // NT$416，還沒完成
    expect(l.totalTwd("claude")).toBeCloseTo(416);
    expect(() => l.reserve("claude", "測試", (SPEND_STOP_TWD - 416) / 32)).toThrow(SpendCapError); // 剛好 450 就停
    expect(() => l.reserve("azure", "測試", 1.5)).not.toThrow();
    l.settle(id, 1);
    expect(l.totalTwd("claude")).toBeCloseTo(32);
    expect(l.entries()[0].pending).toBeUndefined();
  });

  it("帳本檔案壞掉或被鎖住時報錯，不會當成還沒花錢", () => {
    const file = tempFile();
    fs.mkdirSync(path.dirname(file));
    for (const bad of ['{"x":1}', "[{"]) {
      fs.writeFileSync(file, bad);
      expect(() => new SpendLedger(file).reserve("claude", "測試", 0.01)).toThrow();
    }
    fs.writeFileSync(file, "[]");
    fs.mkdirSync(`${file}.lock`);
    expect(() => new SpendLedger(file).reserve("claude", "測試", 0.01)).toThrow(/鎖住/);
  });

  it("多個程式同時預扣：不會互相覆蓋，也不會超過停止線", async () => {
    const file = tempFile();
    const script = path.join(path.dirname(path.dirname(file)), "w.ts");
    fs.writeFileSync(script, `import { SpendLedger } from ${JSON.stringify(path.resolve("src/core/spend-ledger.ts"))};
const l = new SpendLedger(${JSON.stringify(file)});
for (let i = 0; i < 10; i++) try { l.reserve("claude", "w", 0.5); } catch {}`);
    await Promise.all(Array.from({ length: 4 }, () => promisify(execFile)(path.resolve("node_modules/.bin/tsx"), [script])));
    const l = new SpendLedger(file);
    expect(l.entries()).toHaveLength(28); // 每筆 NT$16，28 筆是 448
    expect(l.totalTwd("claude")).toBeLessThan(SPEND_STOP_TWD);
  });

  it("實測計畫的預估，每個服務都低於停止線", () => {
    const rows = planTotals();
    expect(rows.map((r) => r.service)).toEqual(["claude", "openai", "deepgram", "azure"]);
    for (const r of rows) {
      expect(r.twd, r.service).toBeGreaterThan(0);
      expect(r.twd, r.service).toBeLessThan(SPEND_STOP_TWD);
    }
  });
});

describe("連線測試", () => {
  it("Claude：金鑰錯誤時回報未通過", async () => {
    const url = await web((_q, _b, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
    });
    const r = await checkClaude("bad", url);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("authentication_error");
  });

  it("Claude：快速模型與逐句串流都成功才算通過，並回報用量", async () => {
    const card = { isKnowledge: false, confidence: null, firstLine: "我負責訂單系統。", points: ["一"], experience: "", full: "我負責訂單系統。", stallLine: "", missingFacts: [], translation: "", glossary: [] };
    const url = await web((_q, raw, res) => {
      const body = JSON.parse(raw) as { stream?: boolean; model: string };
      if (!body.stream) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify({ firstLine: "好。" }) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, d: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
      send("message_start", { message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      for (const part of JSON.stringify(card).match(/[\s\S]{1,20}/g)!) send("content_block_delta", { index: 0, delta: { type: "text_delta", text: part } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } });
      send("message_stop", {});
      res.end();
    });
    const r = await checkClaude("k", url);
    expect(r.detail).toContain("串流第一行");
    expect(r.ok).toBe(true);
    expect(r.usage.llm).toHaveLength(2);
  });

  it("Deepgram：送出金鑰標頭與音訊，收到定稿就通過", async () => {
    let auth = "";
    let bytes = 0;
    const url = await socket((ws, req) => {
      auth = String(req.headers.authorization);
      ws.on("message", (d, isBinary) => {
        if (!isBinary) return;
        bytes += (d as Buffer).length;
        if (bytes > 6400) ws.send(JSON.stringify({ type: "Results", is_final: true, speech_final: true, start: 0, duration: 1, channel: { alternatives: [{ transcript: "請介紹專案" }] } }));
      });
    });
    const r = await checkStt(deepgramFor("dg-key", url), pcm, 3000, 5);
    expect(r).toMatchObject({ ok: true });
    expect(r.detail).toContain("請介紹專案");
    expect(auth).toBe("Token dg-key");
    expect(r.usage.stt![0].seconds).toBeGreaterThan(0);
  });

  it("OpenAI：完成設定後送聲音，說完一句送 commit，收到定稿就通過", async () => {
    let auth = "";
    const url = await socket((ws, req) => {
      auth = String(req.headers.authorization);
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.on("message", (d) => {
        const m = JSON.parse(d.toString()) as { type: string };
        if (m.type === "session.update") ws.send(JSON.stringify({ type: "session.updated" }));
        if (m.type === "input_audio_buffer.commit") {
          ws.send(JSON.stringify({ type: "input_audio_buffer.committed", item_id: "a" }));
          ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", item_id: "a", transcript: "請介紹專案" }));
        }
      });
    });
    const r = await checkStt(openaiFor("oa-key", url), pcm, 3000, 5);
    expect(r).toMatchObject({ ok: true });
    expect(auth).toBe("Bearer oa-key");
    expect(r.usage.stt![0]).toMatchObject({ provider: "openai" });
  });

  it("語音辨識：被拒絕或一直沒有結果都算未通過", async () => {
    const refuse = await socket((ws) => ws.close(4001, "bad key"));
    expect(await checkStt(deepgramFor("x", refuse), pcm, 3000, 5)).toMatchObject({ ok: false });
    const silent = await socket(() => undefined);
    const r = await checkStt(deepgramFor("x", silent), pcm, 200, 5);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("沒有收到");
  });

  it("Azure：收到聲音才算通過", async () => {
    let key = "";
    const good = await web((q, _b, res) => { key = String(q.headers["ocp-apim-subscription-key"]); res.end(Buffer.alloc(5000)); });
    expect(await checkAzure("az", "eastasia", good)).toMatchObject({ ok: true });
    expect(key).toBe("az");
    const bad = await web((_q, _b, res) => { res.writeHead(401); res.end(); });
    expect(await checkAzure("az", "eastasia", bad)).toMatchObject({ ok: false });
    const empty = await web((_q, _b, res) => res.end());
    expect(await checkAzure("az", "eastasia", empty)).toMatchObject({ ok: false });
  });

  it("Google：未啟用、Client ID 不同都會說明原因，正確時才通過", async () => {
    let enabled = false;
    const url = await web((q, _b, res) => {
      if (q.url!.startsWith("/auth/v1/settings")) return res.end(JSON.stringify({ external: { google: enabled } }));
      res.writeHead(302, { location: "https://accounts.google.com/o/oauth2/v2/auth?client_id=cid" });
      res.end();
    });
    expect((await checkGoogle(url, "anon", "cid")).detail).toContain("還沒啟用");
    enabled = true;
    expect(await checkGoogle(url, "anon", "other")).toMatchObject({ ok: false });
    expect(await checkGoogle(url, "anon", "cid")).toMatchObject({ ok: true });
  });
});

describe("只用授權的金鑰與官方網址", () => {
  it("KEYS_FILE：從共用檔補上服務金鑰，.env.local 有填的優先，檔案裡其他內容不採用", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "il-shared-"));
    const shared = path.join(dir, "keys.env");
    fs.writeFileSync(shared, "OPENAI_API_KEY=shared-o\nDEEPGRAM_API_KEY=shared-d\nNEON_API_KEY=other\n");
    const env = path.join(dir, ".env.local");
    fs.writeFileSync(env, `KEYS_FILE=${shared}\nOPENAI_API_KEY=local-o\nDEEPGRAM_API_KEY=\n`);
    const r = readKeyFiles(env);
    expect(r.OPENAI_API_KEY).toBe("local-o");
    expect(r.DEEPGRAM_API_KEY).toBe("shared-d");
    expect(r.NEON_API_KEY).toBeUndefined();
    fs.writeFileSync(env, `KEYS_FILE=${dir}/missing.env\n`);
    expect(() => readKeyFiles(env)).toThrow(/不存在/);
  });

  it("終端機環境裡同名的金鑰不採用，只認 .env.local", () => {
    const shell = { ANTHROPIC_API_KEY: "from-shell", PATH: "/bin" };
    const none = onlyFileKeys(shell, {});
    expect(none.ANTHROPIC_API_KEY).toBeUndefined();
    expect(none.PATH).toBe("/bin");
    expect(checkKeys(none).some((s) => s.ready)).toBe(false);
    expect(onlyFileKeys(shell, { ANTHROPIC_API_KEY: "from-file" }).ANTHROPIC_API_KEY).toBe("from-file");
  });

  it("環境設了別的閘道或權杖時，Claude 仍連官方網址、只送自己的金鑰", () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://gateway.example.test");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "other-token");
    try {
      const c = claudeClient("k", 1000);
      expect(c.baseURL).toBe("https://api.anthropic.com");
      expect(c.authToken).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
