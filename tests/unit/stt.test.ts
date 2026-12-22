// 兩家語音辨識轉接器：本機假伺服器照官方文件的事件格式回應，不連外、不花錢。
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { resolveStt, sttLabel, sttReady } from "../../src/core/stt/choice";
import { DeepgramStt } from "../../src/core/stt/deepgram";
import { OpenAiStt, TIMING, upsample } from "../../src/core/stt/openai";
import { toTraditional } from "../../src/core/stt/traditional";
import { cleanKeywords, SAMPLE_RATE } from "../../src/core/stt/types";

const closers: (() => void)[] = [];
afterEach(() => {
  closers.splice(0).forEach((c) => c());
  vi.unstubAllEnvs();
});

async function socket(onConnect: (ws: WebSocket, url: string) => void) {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((r) => wss.on("listening", () => r()));
  wss.on("connection", (ws, req) => onConnect(ws, req.url ?? ""));
  closers.push(() => { wss.clients.forEach((c) => c.terminate()); wss.close(); });
  return `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
}

const tone = (ms: number, amp = 6000) => {
  const b = Buffer.alloc(((SAMPLE_RATE * ms) / 1000) * 2);
  for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 6) * amp), i * 2);
  return b;
};
const quiet = (ms: number) => tone(ms, 20);

type Msg = { type: string; audio?: string; session?: { audio: { input: Record<string, unknown> & { transcription: Record<string, unknown> } } } };

/** 假的 OpenAI：onCommit 決定每次 commit 後回什麼 */
async function openai(onCommit: (ws: WebSocket, n: number) => void) {
  const got: Msg[] = [];
  let commits = 0;
  const url = await socket((ws) => {
    ws.send(JSON.stringify({ type: "session.created" }));
    ws.on("message", (d) => {
      const m = JSON.parse(d.toString()) as Msg;
      got.push(m);
      if (m.type === "session.update") ws.send(JSON.stringify({ type: "session.updated" }));
      if (m.type === "input_audio_buffer.commit") onCommit(ws, ++commits);
    });
  });
  return { url, got };
}
const committed = (ws: WebSocket, id: string) => ws.send(JSON.stringify({ type: "input_audio_buffer.committed", item_id: id }));
const completed = (ws: WebSocket, id: string, transcript: string) => ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript }));

describe("選擇語音辨識服務", () => {
  it("管理頁的選擇優先；沒選過或值不認得時用環境變數", () => {
    const env = { STT_PROVIDER: "openai", OPENAI_API_KEY: "a", DEEPGRAM_API_KEY: "b" };
    expect(resolveStt("deepgram", env)).toBe("deepgram");
    expect(resolveStt(null, env)).toBe("openai");
    expect(resolveStt("other", env)).toBe("openai");
  });
  it("STT_PROVIDER=fake 時不管選了什麼都用假服務，不會花到錢", () => {
    expect(resolveStt("openai", { STT_PROVIDER: "fake" })).toBe("fake");
  });
  it("真實模式下沒有金鑰就不能切換", () => {
    expect(sttReady("deepgram", { STT_PROVIDER: "openai", OPENAI_API_KEY: "k", DEEPGRAM_API_KEY: " " })).toBe(false);
    expect(sttReady("openai", { STT_PROVIDER: "openai", OPENAI_API_KEY: "k" })).toBe(true);
  });
  it("選到的那家沒有金鑰時，改用有金鑰的另一家", () => {
    expect(resolveStt("openai", { STT_PROVIDER: "openai", DEEPGRAM_API_KEY: "b" })).toBe("deepgram");
    expect(resolveStt("openai", { STT_PROVIDER: "openai" })).toBe("openai");
  });
  it("場次紀錄的服務名稱", () => {
    expect([sttLabel("deepgram-multi"), sttLabel("openai"), sttLabel("fake")]).toEqual(["Deepgram", "OpenAI", "假服務"]);
  });
});

describe("共用處理", () => {
  it("簡體轉台灣繁體，英文與數字不變", () => {
    expect(toTraditional("请介绍你负责的 backend 项目，有 3 个")).toBe("請介紹你負責的 backend 項目，有 3 個");
  });
  it("關鍵字去掉換行與角括號、去重複與空白", () => {
    expect(cleanKeywords(["虛構<科技>\n公司", "", "PM", "PM"])).toEqual(["虛構 科技 公司", "PM"]);
  });
  it("16 kHz 轉 24 kHz：長度變 1.5 倍，分段處理與一次處理結果相同", () => {
    const pcm = tone(40);
    const whole = upsample(pcm, 0).out;
    expect(whole.length).toBe(pcm.length * 1.5);
    const a = upsample(pcm.subarray(0, 640), 0);
    const b = upsample(pcm.subarray(640), a.prev);
    expect(Buffer.concat([a.out, b.out]).equals(whole)).toBe(true);
  });
});

describe("OpenAI", () => {
  it("設定內容符合官方格式；安靜時不送聲音也不送 commit", async () => {
    const { url, got } = await openai(() => undefined);
    const s = new OpenAiStt("k", url).open({ language: "zh", channel: "other", keywords: ["虛構科技"], handlers: { onFinal: () => {}, onError: () => {} } });
    for (let i = 0; i < 30; i++) s.write(quiet(100));
    await vi.waitFor(() => expect(got).toHaveLength(1));
    const input = got[0].session!.audio.input;
    expect(input).toMatchObject({ format: { type: "audio/pcm", rate: 24000 }, turn_detection: null });
    expect(input.transcription).toMatchObject({ model: "gpt-live-transcribe", languages: ["zh-tw", "en"], keywords: ["虛構科技"] });
    expect(input.transcription).not.toHaveProperty("language");
    expect(s.audioSeconds).toBe(0);
    s.close();
  });

  it("兩句話各送一次 commit；結果先到後到都照說話順序輸出，並轉成繁體", async () => {
    const finals: { text: string; startMs: number; endMs: number }[] = [];
    const { url, got } = await openai((ws, n) => {
      committed(ws, `i${n}`);
      if (n === 2) {
        completed(ws, "i2", "第二题");
        completed(ws, "i1", "第一题");
      }
    });
    const s = new OpenAiStt("k", url).open({ language: "zh", channel: "other", handlers: { onFinal: (r) => finals.push(r), onError: (e) => { throw e; } } });
    for (const b of [quiet(500), tone(1000), quiet(800), tone(600), quiet(800)]) s.write(b);
    await vi.waitFor(() => expect(finals).toHaveLength(2));
    expect(finals.map((f) => f.text)).toEqual(["第一題", "第二題"]);
    expect(finals[0].startMs).toBeCloseTo(500, -2);
    expect(finals[0].endMs).toBeCloseTo(1500, -2);
    expect(got.filter((m) => m.type === "input_audio_buffer.commit")).toHaveLength(2);
    // 送出的聲音＝兩段話＋前後留白，比整段 3.7 秒少；計費秒數與實際送出的一致
    const sent = got.filter((m) => m.audio).reduce((a, m) => a + Buffer.from(m.audio!, "base64").length, 0) / 48000;
    expect(s.audioSeconds).toBeCloseTo(sent, 2);
    expect(s.audioSeconds).toBeLessThan(3.4);
    s.close();
  });

  it("持續的固定噪音不會永遠當成說話", async () => {
    const { url } = await openai(() => undefined);
    const s = new OpenAiStt("k", url).open({ language: "zh", channel: "other", handlers: { onFinal: () => {}, onError: () => {} } });
    for (let i = 0; i < 1200; i++) s.write(tone(100, 500)); // 2 分鐘
    expect(s.audioSeconds).toBeLessThan(60);
    s.close();
  });

  it("說到一半就結束：補送 commit，等到最後一句的文字才關閉", async () => {
    const finals: string[] = [];
    let closed = false;
    const { url } = await openai((ws) => { committed(ws, "x"); setTimeout(() => completed(ws, "x", "最後一句"), 50); });
    const s = new OpenAiStt("k", url).open({ language: "zh", channel: "self", handlers: { onFinal: (r) => finals.push(r.text), onError: (e) => { throw e; }, onClose: () => void (closed = true) } });
    s.write(tone(600));
    s.close();
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(finals).toEqual(["最後一句"]);
  });

  it("服務回報錯誤或斷線：只通知一次，訊息裡的金鑰會被遮掉", async () => {
    const errors: string[] = [];
    const { url } = await openai((ws) => {
      ws.send(JSON.stringify({ type: "error", error: { code: "invalid_api_key", message: "Incorrect API key: sk-abc***xyz" } }));
      ws.close();
    });
    const s = new OpenAiStt("k", url).open({ language: "zh", channel: "other", handlers: { onFinal: () => {}, onError: (e) => errors.push(e.message) } });
    s.write(Buffer.concat([tone(300), quiet(700)]));
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("invalid_api_key");
    expect(errors[0]).not.toContain("sk-abc");
  });

  it("還沒連上就關閉，不會回報錯誤", async () => {
    const errors: Error[] = [];
    const { url } = await openai(() => undefined);
    new OpenAiStt("k", url).open({ language: "zh", channel: "other", handlers: { onFinal: () => {}, onError: (e) => errors.push(e) } }).close();
    await new Promise((r) => setTimeout(r, 50));
    expect(errors).toEqual([]);
  });
});

describe("OpenAI：部分失敗", () => {
  const say = Buffer.concat([tone(400), quiet(700)]);
  const open = (url: string, h: { finals?: string[]; errors?: string[]; warnings?: string[]; partials?: string[] }) =>
    new OpenAiStt("raw-key-123", url).open({ language: "zh", channel: "other", handlers: {
      onFinal: (r) => h.finals?.push(r.text), onError: (e) => h.errors?.push(e.message), onWarning: (m) => h.warnings?.push(m), onPartial: (t) => h.partials?.push(t),
    } });

  it("第一句一直沒有結果：時間到就略過，後面的句子照常輸出，串流不中斷", async () => {
    const before = TIMING.resultMs;
    TIMING.resultMs = 150;
    try {
      const h = { finals: [] as string[], errors: [] as string[], warnings: [] as string[] };
      const { url } = await openai((ws, n) => { committed(ws, `i${n}`); if (n > 1) completed(ws, `i${n}`, `第${n}句`); });
      const s = open(url, h);
      s.write(say);
      s.write(say);
      await vi.waitFor(() => expect(h.finals).toEqual(["第2句"]));
      expect(h.errors).toEqual([]);
      expect(h.warnings).toHaveLength(1);
      s.write(say);
      await vi.waitFor(() => expect(h.finals).toEqual(["第2句", "第3句"]));
      s.close();
    } finally {
      TIMING.resultMs = before;
    }
  });

  it("單句失敗只略過那一句；連續兩句失敗才當成服務不能用", async () => {
    const h = { errors: [] as string[], warnings: [] as string[] };
    const { url } = await openai((ws, n) => {
      committed(ws, `i${n}`);
      ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.failed", item_id: `i${n}`, error: { message: "quota" } }));
    });
    const s = open(url, h);
    s.write(say);
    await vi.waitFor(() => expect(h.warnings).toHaveLength(1));
    expect(h.errors).toEqual([]);
    s.write(say);
    await vi.waitFor(() => expect(h.errors).toHaveLength(1));
    s.close();
  });

  it("斷線時，前一句沒結果也不會讓後面已辨識好的句子消失；實際金鑰不會出現在訊息裡", async () => {
    const h = { finals: [] as string[], errors: [] as string[] };
    const { url } = await openai((ws, n) => {
      committed(ws, `i${n}`);
      if (n === 2) { completed(ws, "i2", "第二句"); ws.close(1011, "bad raw-key-123"); }
    });
    const s = open(url, h);
    s.write(say);
    s.write(say);
    await vi.waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.finals).toEqual(["第二句"]);
    expect(h.errors[0]).not.toContain("raw-key-123");
  });

  it("剛好在 30 秒強制分段後結束：不會多送一次空的 commit，也不會拖慢關閉", async () => {
    const { url, got } = await openai((ws, n) => { committed(ws, `i${n}`); completed(ws, `i${n}`, "長句"); });
    const s = open(url, {});
    // 有起伏的說話聲，每 200 毫秒一個音節，中間不到 0.5 秒的停頓
    let ms = 0;
    while (!got.some((m) => m.type === "input_audio_buffer.commit") && ms < 40_000) {
      s.write(ms % 200 < 140 ? tone(20) : quiet(20));
      ms += 20;
      if (ms > 29_900) await new Promise((r) => setTimeout(r, 2));
    }
    await new Promise((r) => setTimeout(r, 20));
    const t = Date.now();
    s.close();
    await s.drained;
    expect(Date.now() - t).toBeLessThan(1000);
    const types = got.map((m) => m.type);
    types.forEach((x, i) => { if (x === "input_audio_buffer.commit") expect(types[i - 1]).toBe("input_audio_buffer.append"); });
  });

  it("一分鐘有起伏的中等音量說話，全部都有送出", async () => {
    const { url } = await openai((ws, n) => { committed(ws, `i${n}`); completed(ws, `i${n}`, "句"); });
    const s = open(url, {});
    await new Promise((r) => setTimeout(r, 50));
    for (let ms = 0; ms < 60_000; ms += 200) s.write(Buffer.concat([tone(180, 1900), tone(20, 700)]));
    expect(s.audioSeconds).toBeGreaterThan(59);
    s.close();
  });

  it("兩句的即時文字交錯到達時，各自累積不互相清掉", async () => {
    const h = { partials: [] as string[] };
    const delta = (ws: WebSocket, id: string, d: string) => ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.delta", item_id: id, delta: d }));
    const { url } = await openai((ws) => { delta(ws, "a", "我負責"); delta(ws, "b", "第二"); delta(ws, "a", "後端"); });
    const s = open(url, h);
    s.write(say);
    await vi.waitFor(() => expect(h.partials).toEqual(["我負責", "第二", "我負責後端"]));
    s.close();
  });

  it("沒有連上服務時，用量是 0", async () => {
    const url = await socket(() => undefined); // 一直不回 session.created
    const s = open(url, {});
    s.write(say);
    await new Promise((r) => setTimeout(r, 50));
    expect(s.audioSeconds).toBe(0);
    s.close();
  });
});

describe("Deepgram", () => {
  const result = (ws: WebSocket, transcript: string, start: number, speech_final = true) =>
    ws.send(JSON.stringify({ type: "Results", is_final: true, speech_final, start, duration: 1, channel: { alternatives: [{ transcript }] } }));

  it("中文場次用中英夾雜模式、不同意訓練、帶關鍵字；短停頓後接著說會併成一句並轉繁體", async () => {
    let query = "";
    const finals: string[] = [];
    const url = await socket((ws, u) => {
      query = u;
      result(ws, "你负责的 backend", 0);
      setTimeout(() => result(ws, "项目是什么？", 1.1), 80);
    });
    const stt = new DeepgramStt("k", url);
    expect(stt.ratesKey("zh")).toBe("deepgram-multi");
    expect(stt.ratesKey("en")).toBe("deepgram"); // 英文場次用單一語言，單價不同
    const s = stt.open({ language: "zh", channel: "other", keywords: ["虛構科技"], handlers: { onFinal: (r) => finals.push(r.text), onError: (e) => { throw e; } } });
    await vi.waitFor(() => expect(finals).toHaveLength(1));
    expect(finals[0]).toBe("你負責的 backend 項目是什麼？");
    const p = new URLSearchParams(query.split("?")[1]);
    expect(Object.fromEntries(p)).toMatchObject({ language: "multi", endpointing: "100", mip_opt_out: "true", keyterm: "虛構科技" });
    s.close();
  });

  it("結束時等服務送回最後的結果再關閉；斷線原因裡的金鑰會被遮掉", async () => {
    const finals: string[] = [];
    const errors: string[] = [];
    const url = await socket((ws) => ws.on("message", (d, bin) => {
      if (!bin && d.toString().includes("CloseStream")) { result(ws, "最後一句", 0, false); ws.close(); }
      if (bin && (d as Buffer).length === 2) ws.close(1011, "bad raw-key-123");
    }));
    const h = { onFinal: (r: { text: string }) => void finals.push(r.text), onError: (e: Error) => void errors.push(e.message) };
    const s = new DeepgramStt("raw-key-123", url).open({ language: "zh", channel: "other", handlers: h });
    s.write(tone(100));
    await vi.waitFor(() => expect(s.audioSeconds).toBeCloseTo(0.1));
    s.close();
    await s.drained;
    expect(finals).toEqual(["最後一句"]);
    new DeepgramStt("raw-key-123", url).open({ language: "zh", channel: "other", handlers: h }).write(Buffer.alloc(2));
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]).not.toContain("raw-key-123");
  });

  it("停頓夠久就分成兩句", async () => {
    const finals: string[] = [];
    const url = await socket((ws) => { result(ws, "第一句", 0); setTimeout(() => result(ws, "第二句", 2), 450); });
    const s = new DeepgramStt("k", url).open({ language: "zh", channel: "other", handlers: { onFinal: (r) => finals.push(r.text), onError: (e) => { throw e; } } });
    await vi.waitFor(() => expect(finals).toEqual(["第一句", "第二句"]), 2000);
    s.close();
  });

  it("還沒連上就關閉，不會回報錯誤", async () => {
    const errors: Error[] = [];
    const url = await socket(() => undefined);
    new DeepgramStt("k", url).open({ language: "en", channel: "other", handlers: { onFinal: () => {}, onError: (e) => errors.push(e) } }).close();
    await new Promise((r) => setTimeout(r, 50));
    expect(errors).toEqual([]);
  });
});
