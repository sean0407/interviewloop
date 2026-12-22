// Deepgram 串流語音辨識轉接器（Nova-3）。第一個 goal 沒有金鑰，從未實際連線過。
// 依官方文件：wss://api.deepgram.com/v1/listen，標頭 Authorization: Token <金鑰>；
// 台灣中文用 language=zh-TW（輸出繁體）；language=multi 可辨識中英夾雜，但中文輸出為簡體，需另外轉換。
// 連線 10 秒沒有音訊會被關閉，所以沒有音訊時每 4 秒送 KeepAlive；結束時送 CloseStream。
import WebSocket from "ws";
import { SAMPLE_RATE, type SttHandlers, type SttLanguage, type SttProvider, type SttStream } from "./types";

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

  constructor(apiKey: string, language: SttLanguage, private h: SttHandlers, url: string) {
    const lang = language === "zh" ? process.env.DEEPGRAM_LANGUAGE_ZH || "zh-TW" : process.env.DEEPGRAM_LANGUAGE_EN || "en";
    const params = new URLSearchParams({
      model: process.env.DEEPGRAM_MODEL || "nova-3",
      language: lang,
      encoding: "linear16",
      sample_rate: String(SAMPLE_RATE),
      channels: "1",
      interim_results: "true",
      punctuate: "true",
      smart_format: "true",
      endpointing: "300",
      utterance_end_ms: "1000",
      vad_events: "true",
    });
    this.ws = new WebSocket(`${url}?${params}`, { headers: { Authorization: `Token ${apiKey}` } });
    this.ws.on("open", () => {
      for (const b of this.queue) this.ws.send(b);
      this.queue = [];
    });
    this.ws.on("message", (raw) => this.onMessage(raw.toString()));
    this.ws.on("error", (e) => this.h.onError(e instanceof Error ? e : new Error(String(e))));
    this.ws.on("close", (code, reason) => {
      clearInterval(this.keepAlive);
      if (!this.closed) this.h.onError(new Error(`Deepgram 連線中斷（${code} ${reason.toString()}）`));
      this.h.onClose?.();
    });
    this.keepAlive = setInterval(() => {
      if (this.ws.readyState === WebSocket.OPEN && Date.now() - this.lastSend > 4000) this.ws.send(JSON.stringify({ type: "KeepAlive" }));
    }, 2000);
  }

  get audioSeconds() {
    return this.samples / SAMPLE_RATE;
  }

  private emit() {
    const text = this.parts.join(" ").replace(/\s+([，。？！,.?!])/g, "$1").trim();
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
      if (!m.is_final) {
        if (t) this.h.onPartial?.([...this.parts, t].join(" "));
        return;
      }
      if (t) {
        if (this.utterStart == null) this.utterStart = (m.start ?? 0) * 1000;
        this.utterEnd = ((m.start ?? 0) + (m.duration ?? 0)) * 1000;
        this.parts.push(t);
      }
      if (m.speech_final) this.emit();
    } else if (m.type === "UtteranceEnd") {
      if (this.parts.length) this.emit();
    }
  }

  write(pcm16: Buffer) {
    if (this.closed) return;
    this.samples += Math.floor(pcm16.length / 2);
    this.lastSend = Date.now();
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(pcm16);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(pcm16);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.keepAlive);
    if (this.parts.length) this.emit();
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "CloseStream" }));
      setTimeout(() => this.ws.close(), 1500);
    } else this.ws.terminate();
  }
}

export class DeepgramStt implements SttProvider {
  readonly name = "deepgram";
  readonly ratesKey: string;
  constructor(private apiKey = process.env.DEEPGRAM_API_KEY, private url = "wss://api.deepgram.com/v1/listen") {
    if (!apiKey) throw new Error("DEEPGRAM_API_KEY 未設定");
    this.ratesKey = (process.env.DEEPGRAM_LANGUAGE_ZH || "").startsWith("multi") ? "deepgram-multi" : "deepgram";
  }
  open(opts: { language: SttLanguage; channel: "other" | "self"; handlers: SttHandlers }): SttStream {
    return new DeepgramStream(this.apiKey!, opts.language, opts.handlers, this.url);
  }
}
