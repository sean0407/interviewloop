// Deepgram 串流語音辨識轉接器（Nova-3）。只用本機假伺服器測過，還沒連過真實服務。
// 依官方文件：wss://api.deepgram.com/v1/listen，標頭 Authorization: Token <金鑰>；
// 中文場次用 language=multi（中英夾雜，中文輸出為簡體，這裡轉成繁體）；也可設 DEEPGRAM_LANGUAGE_ZH=zh-TW 改用單一語言。
// 中英夾雜時官方建議 endpointing=100，停頓很短就會定稿，所以定稿後再等一下，對方接著說就併成同一句。
// mip_opt_out=true：不同意把面試內容用於訓練模型。
// 連線 10 秒沒有音訊會被關閉，所以沒有音訊時每 4 秒送 KeepAlive；結束時送 CloseStream。
import WebSocket from "ws";
import { toTraditional } from "./traditional";
import { cleanKeywords, safeMessage, SAMPLE_RATE, type SttHandlers, type SttLanguage, type SttProvider, type SttStream } from "./types";

const zhLanguage = () => process.env.DEEPGRAM_LANGUAGE_ZH || "multi";
const enLanguage = () => process.env.DEEPGRAM_LANGUAGE_EN || "en";
const MERGE_MS = 300;

class DeepgramStream implements SttStream {
  private ws: WebSocket;
  private queue: Buffer[] = [];
  private samples = 0;
  private parts: string[] = [];
  private utterStart: number | null = null;
  private utterEnd = 0;
  private lastSend = Date.now();
  private keepAlive: NodeJS.Timeout;
  private closed = false;
  private failed = false;
  private emitTimer: NodeJS.Timeout | null = null;
  private closeTimer: NodeJS.Timeout | null = null;
  private mergeMs: number;
  readonly drained: Promise<void>;

  constructor(private apiKey: string, language: SttLanguage, private h: SttHandlers, url: string, keywords: string[]) {
    const lang = language === "zh" ? zhLanguage() : enLanguage();
    const params = new URLSearchParams({
      model: process.env.DEEPGRAM_MODEL || "nova-3",
      language: lang,
      encoding: "linear16",
      sample_rate: String(SAMPLE_RATE),
      channels: "1",
      interim_results: "true",
      punctuate: "true",
      smart_format: "true",
      endpointing: lang === "multi" ? "100" : "300",
      mip_opt_out: "true",
      utterance_end_ms: "1000",
      vad_events: "true",
    });
    for (const k of keywords) params.append("keyterm", k);
    this.mergeMs = lang === "multi" ? MERGE_MS : 0;
    this.ws = new WebSocket(`${url}?${params}`, { headers: { Authorization: `Token ${apiKey}` }, handshakeTimeout: 10_000 });
    this.drained = new Promise((resolve) => this.ws.once("close", () => queueMicrotask(resolve)));
    this.ws.on("open", () => {
      for (const b of this.queue.splice(0)) this.sendAudio(b);
    });
    this.ws.on("message", (raw) => this.onMessage(raw.toString()));
    this.ws.on("error", (e) => this.fail(e.message));
    this.ws.on("close", (code, reason) => {
      clearInterval(this.keepAlive);
      if (this.closeTimer) clearTimeout(this.closeTimer);
      if (this.parts.length) this.emit();
      this.fail(`連線中斷（${code} ${reason.toString()}）`);
      this.h.onClose?.();
    });
    this.keepAlive = setInterval(() => {
      if (this.ws.readyState === WebSocket.OPEN && Date.now() - this.lastSend > 4000) this.ws.send(JSON.stringify({ type: "KeepAlive" }));
    }, 2000);
  }

  get audioSeconds() {
    return this.samples / SAMPLE_RATE;
  }

  private fail(message: string) {
    if (this.closed || this.failed) return;
    this.failed = true;
    this.h.onError(new Error(`Deepgram：${safeMessage(message, this.apiKey)}`));
  }

  private text(extra: string[] = []) {
    return toTraditional([...this.parts, ...extra].join(" ").replace(/\s+([，。？！,.?!])/g, "$1").trim());
  }

  private emit() {
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
    const text = this.text();
    if (text) this.h.onFinal({ text, startMs: this.utterStart ?? 0, endMs: this.utterEnd });
    this.parts = [];
    this.utterStart = null;
  }

  private onMessage(s: string) {
    let m: { type?: string; is_final?: boolean; speech_final?: boolean; start?: number; duration?: number; channel?: { alternatives?: { transcript?: string }[] } };
    try {
      m = JSON.parse(s);
    } catch {
      return;
    }
    if (m.type === "Results") {
      const t = m.channel?.alternatives?.[0]?.transcript ?? "";
      if (t && this.emitTimer) {
        clearTimeout(this.emitTimer); // 停頓後又接著說：併成同一句
        this.emitTimer = null;
      }
      if (!m.is_final) {
        if (t) this.h.onPartial?.(this.text([t]));
        return;
      }
      if (t) {
        if (this.utterStart == null) this.utterStart = (m.start ?? 0) * 1000;
        this.utterEnd = ((m.start ?? 0) + (m.duration ?? 0)) * 1000;
        this.parts.push(t);
      }
      if (m.speech_final && this.parts.length) {
        if (this.mergeMs) this.emitTimer ??= setTimeout(() => this.emit(), this.mergeMs);
        else this.emit();
      }
    } else if (m.type === "UtteranceEnd") {
      if (this.parts.length) this.emit();
    }
  }

  private sendAudio(pcm16: Buffer) {
    this.ws.send(pcm16);
    this.samples += Math.floor(pcm16.length / 2);
    this.lastSend = Date.now();
  }

  write(pcm16: Buffer) {
    if (this.closed) return;
    if (this.ws.readyState === WebSocket.OPEN) this.sendAudio(pcm16);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(pcm16);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.keepAlive);
    // CloseStream 之後服務會送回剩下的結果再關閉連線；連線關閉時一併輸出
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "CloseStream" }));
      this.closeTimer = setTimeout(() => this.ws.terminate(), 3000);
    } else this.ws.terminate();
  }
}

export class DeepgramStt implements SttProvider {
  readonly name = "deepgram";
  constructor(private apiKey = process.env.DEEPGRAM_API_KEY, private url = "wss://api.deepgram.com/v1/listen") {
    if (!apiKey) throw new Error("DEEPGRAM_API_KEY 未設定");
  }
  ratesKey(language: SttLanguage) {
    return (language === "zh" ? zhLanguage() : enLanguage()) === "multi" ? "deepgram-multi" : "deepgram";
  }
  open(opts: { language: SttLanguage; channel: "other" | "self"; handlers: SttHandlers; keywords?: string[] }): SttStream {
    return new DeepgramStream(this.apiKey!, opts.language, opts.handlers, this.url, cleanKeywords(opts.keywords));
  }
}
