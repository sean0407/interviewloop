// OpenAI 即時語音轉文字轉接器（gpt-live-transcribe）。只用本機假伺服器測過，還沒連過真實服務。
// 依官方文件（2026-12-23 查）：
// - wss://api.openai.com/v1/realtime?intent=transcription；收到 session.created 後送 session.update，session.updated 後才送聲音
// - 只收 24 kHz、單聲道、PCM16；服務不會自動斷句，要由這裡判斷一句話說完再送 commit
// - 各句的 completed 不保證照順序到，用 item_id 對回送出的順序
// 只送有人說話的片段（前面多留 0.3 秒）：空白不送出，不必為安靜的時間付費。
import WebSocket from "ws";
import { toTraditional } from "./traditional";
import { cleanKeywords, rms, safeMessage, SAMPLE_RATE, type SttHandlers, type SttLanguage, type SttProvider, type SttStream } from "./types";

const FRAME_MS = 20;
const FRAME_BYTES = (SAMPLE_RATE * 2 * FRAME_MS) / 1000;
const START_MS = 60; // 連續這麼久有聲音才算開始說話
const END_SILENCE_MS = 500;
const PRE_ROLL_MS = 300;
const MAX_TURN_MS = 30_000; // 一直沒有停頓時也要分段，不然遲遲沒有文字
const MIN_LEVEL = 0.006;
const MAX_NOISE = 0.012; // 環境音量的上限：再高會把輕聲說話也當成安靜
const MAX_LOST_IN_A_ROW = 2; // 連續這麼多句沒有結果，就當成服務不能用
const READY_TIMEOUT_MS = 10_000;
const CLOSE_WAIT_MS = 3000;

/** 16 kHz → 24 kHz（每 2 個取樣變 3 個，線性內插）。prev 是上一段的最後一個取樣 */
export function upsample(pcm: Buffer, prev: number): { out: Buffer; prev: number } {
  const n = Math.floor(pcm.length / 4) * 2;
  const out = Buffer.alloc((n / 2) * 3 * 2);
  let at = 0;
  for (let i = 0; i < n; i += 2) {
    const b = pcm.readInt16LE(i * 2);
    const c = pcm.readInt16LE(i * 2 + 2);
    at = out.writeInt16LE(prev, at);
    at = out.writeInt16LE(Math.round(prev + ((b - prev) * 2) / 3), at);
    at = out.writeInt16LE(Math.round(b + (c - b) / 3), at);
    prev = c;
  }
  return { out, prev };
}

export const TIMING = { resultMs: 10_000 }; // 測試會調短

type Turn = { startMs: number; endMs: number; itemId?: string; text?: string; timer: NodeJS.Timeout };
type ServerEvent = { type?: string; item_id?: string; delta?: string; transcript?: string; error?: { code?: string | null; message?: string } };

class OpenAiStream implements SttStream {
  private ws: WebSocket;
  private ready = false;
  private closed = false;
  private failed = false;
  private outbox: { json: string; bytes: number }[] = [];
  private uncommitted = false; // 上次 commit 之後有沒有再送過聲音；空的 commit 會被服務拒絕
  private lostInARow = 0;
  readonly drained: Promise<void>;
  private readyTimer: NodeJS.Timeout;
  private ping: NodeJS.Timeout;
  private closeTimer: NodeJS.Timeout | null = null;

  // 斷句
  private rest: Buffer = Buffer.alloc(0);
  private preRoll: Buffer[] = [];
  private clockMs = 0; // 收到的聲音長度（含沒送出的空白）
  private noise = 0.002;
  private loudMs = 0;
  private speaking = false;
  private turnStart = 0;
  private lastVoice = 0;
  private prevSample = 0;
  private sentBytes = 0;

  // 已送出 commit、等待文字的句子，依說話順序
  private turns: Turn[] = [];
  private results = new Map<string, string>();
  private partials = new Map<string, string>();

  constructor(private apiKey: string, language: SttLanguage, private h: SttHandlers, url: string, model: string, keywords: string[]) {
    this.ws = new WebSocket(url, { headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: READY_TIMEOUT_MS });
    this.drained = new Promise((resolve) => this.ws.once("close", () => queueMicrotask(resolve)));
    this.readyTimer = setTimeout(() => this.fail("連線後沒有完成設定"), READY_TIMEOUT_MS);
    this.ping = setInterval(() => {
      if (this.ws.readyState === WebSocket.OPEN) this.ws.ping();
    }, 15_000);
    const zh = language === "zh";
    const setup = {
      type: "session.update",
      session: {
        type: "transcription",
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            transcription: {
              model,
              languages: zh ? ["zh-tw", "en"] : ["en"],
              ...(zh ? { prompt: "台灣的求職面試對話，使用繁體中文，夾雜英文專有名詞。" } : {}),
              ...(keywords.length ? { keywords } : {}),
            },
            turn_detection: null,
          },
        },
      },
    };
    this.ws.on("message", (raw) => this.onMessage(raw.toString(), setup));
    this.ws.on("error", (e) => this.fail(e.message));
    this.ws.on("close", (code, reason) => {
      this.fail(`連線中斷（${code} ${reason.toString()}）`);
      this.salvage();
      this.cleanup();
      this.h.onClose?.();
    });
  }

  get audioSeconds() {
    return this.sentBytes / 2 / SAMPLE_RATE;
  }

  private fail(message: string) {
    if (this.closed || this.failed) return;
    this.failed = true;
    if (!this.ready) this.outbox = [];
    this.salvage();
    this.h.onError(new Error(`OpenAI 語音辨識：${safeMessage(message, this.apiKey)}`));
  }

  /** 連線不能用了：前面有句子沒結果時，後面已經辨識好的仍要輸出 */
  private salvage() {
    for (const t of [...this.turns]) if (t.itemId && this.results.has(t.itemId)) this.finish(t);
  }

  /** 輸出一句並移出佇列 */
  private finish(t: Turn) {
    const text = toTraditional(this.results.get(t.itemId!) ?? "").trim();
    this.results.delete(t.itemId!);
    this.partials.delete(t.itemId!);
    clearTimeout(t.timer);
    this.turns = this.turns.filter((x) => x !== t);
    if (text) this.h.onFinal({ text, startMs: t.startMs, endMs: t.endMs });
  }

  /** 這一句沒有結果：略過它，不擋住後面的句子 */
  private lose(itemId: string, message: string) {
    this.results.set(itemId, "");
    this.flush();
    if (++this.lostInARow >= MAX_LOST_IN_A_ROW) this.fail(message);
    else if (!this.closed) this.h.onWarning?.(`OpenAI 語音辨識：${safeMessage(message, this.apiKey)}`);
  }

  private cleanup() {
    clearTimeout(this.readyTimer);
    clearInterval(this.ping);
    if (this.closeTimer) clearTimeout(this.closeTimer);
    for (const t of this.turns) clearTimeout(t.timer);
    this.turns = [];
  }

  private send(msg: object, bytes = 0) {
    this.outbox.push({ json: JSON.stringify(msg), bytes });
    if (this.ready) this.flushOutbox();
  }

  private flushOutbox() {
    for (const m of this.outbox.splice(0)) {
      if (this.ws.readyState !== WebSocket.OPEN) return;
      this.ws.send(m.json);
      this.sentBytes += m.bytes;
    }
  }

  private onMessage(raw: string, setup: object) {
    let m: ServerEvent;
    try {
      m = JSON.parse(raw) as ServerEvent;
    } catch {
      return;
    }
    switch (m.type) {
      case "session.created":
        this.ws.send(JSON.stringify(setup));
        break;
      case "session.updated":
        if (this.ready) break;
        this.ready = true;
        clearTimeout(this.readyTimer);
        this.flushOutbox();
        break;
      case "input_audio_buffer.committed": {
        const t = this.turns.find((x) => !x.itemId);
        if (t && m.item_id) t.itemId = m.item_id;
        this.flush();
        break;
      }
      case "conversation.item.input_audio_transcription.delta":
        if (!m.item_id) break;
        this.partials.set(m.item_id, (this.partials.get(m.item_id) ?? "") + (m.delta ?? ""));
        if (this.partials.get(m.item_id)!.trim() && !this.closed) this.h.onPartial?.(toTraditional(this.partials.get(m.item_id)!));
        break;
      case "conversation.item.input_audio_transcription.completed":
        this.lostInARow = 0;
        if (m.item_id) this.results.set(m.item_id, m.transcript ?? "");
        this.flush();
        break;
      case "conversation.item.input_audio_transcription.failed":
        if (m.item_id) this.lose(m.item_id, m.error?.message ?? "有一句話辨識失敗");
        break;
      case "error":
        this.fail(`${m.error?.message ?? "未知錯誤"}${m.error?.code ? `（${m.error.code}）` : ""}`);
        break;
    }
  }

  /** 依說話順序輸出已經有結果的句子 */
  private flush() {
    while (this.turns.length) {
      const t = this.turns[0];
      if (!t.itemId || !this.results.has(t.itemId)) break;
      this.finish(t);
    }
    if (this.closed && !this.turns.length) this.ws.close();
  }

  private append(pcm: Buffer) {
    this.uncommitted = true;
    const { out, prev } = upsample(pcm, this.prevSample);
    this.prevSample = prev;
    this.send({ type: "input_audio_buffer.append", audio: out.toString("base64") }, pcm.length);
  }

  private commit() {
    if (!this.uncommitted) return;
    this.uncommitted = false;
    this.send({ type: "input_audio_buffer.commit" });
    const turn: Turn = {
      startMs: this.turnStart,
      endMs: this.lastVoice,
      timer: setTimeout(() => {
        // 連 commit 都沒被確認，之後的句子會對不上，只能重連
        if (turn.itemId) this.lose(turn.itemId, "有一句話太久沒有結果");
        else this.fail("太久沒有收到回應");
      }, TIMING.resultMs),
    };
    this.turns.push(turn);
  }

  private frame(f: Buffer, out: Buffer[]) {
    const level = rms(f);
    this.clockMs += FRAME_MS;
    const loud = level > Math.max(MIN_LEVEL, this.noise * 3);
    // 環境音量：變小時很快跟上，變大時慢慢跟上，固定的風扇聲不會一直被當成說話
    this.noise = level < this.noise ? this.noise * 0.9 + level * 0.1 : Math.min(this.noise * 1.002 + 1e-6, MAX_NOISE);
    if (loud) this.lastVoice = this.clockMs;
    if (!this.speaking) {
      this.preRoll.push(f);
      if (this.preRoll.length > PRE_ROLL_MS / FRAME_MS) this.preRoll.shift();
      this.loudMs = loud ? this.loudMs + FRAME_MS : 0;
      if (this.loudMs < START_MS) return;
      this.speaking = true;
      this.turnStart = this.clockMs - this.loudMs;
      this.prevSample = 0;
      out.push(...this.preRoll);
      this.preRoll = [];
      return;
    }
    out.push(f);
    const ended = this.clockMs - this.lastVoice >= END_SILENCE_MS;
    if (!ended && this.clockMs - this.turnStart < MAX_TURN_MS) return;
    this.append(Buffer.concat(out.splice(0)));
    this.commit();
    if (ended) {
      this.speaking = false;
      this.loudMs = 0;
    } else this.turnStart = this.clockMs;
  }

  write(pcm16: Buffer) {
    if (this.closed || this.failed) return;
    const all = this.rest.length ? Buffer.concat([this.rest, pcm16]) : pcm16;
    const out: Buffer[] = [];
    let at = 0;
    for (; at + FRAME_BYTES <= all.length; at += FRAME_BYTES) this.frame(all.subarray(at, at + FRAME_BYTES), out);
    this.rest = Buffer.from(all.subarray(at));
    if (out.length) this.append(Buffer.concat(out));
  }

  close() {
    if (this.closed) return;
    if (this.speaking && !this.failed) this.commit();
    this.closed = true;
    this.speaking = false;
    clearTimeout(this.readyTimer);
    // 還有句子在等結果就再等一下；沒有就直接關閉
    this.closeTimer = setTimeout(() => this.ws.terminate(), CLOSE_WAIT_MS);
    if (this.turns.length && this.ws.readyState <= WebSocket.OPEN) return;
    if (this.ws.readyState === WebSocket.CONNECTING) this.ws.terminate();
    else this.ws.close();
  }
}

export class OpenAiStt implements SttProvider {
  readonly name = "openai";
  ratesKey() {
    return "openai";
  }
  constructor(private apiKey = process.env.OPENAI_API_KEY, private url = "wss://api.openai.com/v1/realtime?intent=transcription") {
    if (!apiKey) throw new Error("OPENAI_API_KEY 未設定");
  }
  open(opts: { language: SttLanguage; channel: "other" | "self"; handlers: SttHandlers; keywords?: string[] }): SttStream {
    return new OpenAiStream(this.apiKey!, opts.language, opts.handlers, this.url, "gpt-live-transcribe", cleanKeywords(opts.keywords));
  }
}
