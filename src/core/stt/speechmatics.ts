// Speechmatics 即時語音辨識轉接器。第一個 goal 沒有金鑰，從未實際連線過。
// 依官方文件：wss://eu.rt.speechmatics.com/v2（可用 SPEECHMATICS_RT_URL 改區域），標頭 Authorization: Bearer <金鑰>；
// 連上後先送 StartRecognition，收到 RecognitionStarted 才送音訊（二進位）；
// 中文 language=cmn 搭配 output_locale=cmn-Hant 輸出繁體；中英夾雜可用 cmn_en（需確認帳號方案支援）。
// 收 AddTranscript（定稿）與 EndOfUtterance（一句話結束）；結束時送 EndOfStream 並附 last_seq_no。
import WebSocket from "ws";
import { SAMPLE_RATE, type SttHandlers, type SttLanguage, type SttProvider, type SttStream } from "./types";

type Msg = {
  message: string;
  metadata?: { transcript?: string; start_time?: number; end_time?: number };
  reason?: string;
  type?: string;
};

class SpeechmaticsStream implements SttStream {
  private ws: WebSocket;
  private started = false;
  private queue: Buffer[] = [];
  private seq = 0;
  private samples = 0;
  private parts: string[] = [];
  private utterStart: number | null = null;
  private utterEnd = 0;
  private closed = false;

  constructor(apiKey: string, language: SttLanguage, private h: SttHandlers, url: string) {
    this.ws = new WebSocket(url, { headers: { Authorization: `Bearer ${apiKey}` } });
    const lang = language === "zh" ? process.env.SPEECHMATICS_LANGUAGE_ZH || "cmn" : "en";
    this.ws.on("open", () => {
      this.ws.send(
        JSON.stringify({
          message: "StartRecognition",
          audio_format: { type: "raw", encoding: "pcm_s16le", sample_rate: SAMPLE_RATE },
          transcription_config: {
            language: lang,
            ...(lang.startsWith("cmn") ? { output_locale: "cmn-Hant" } : {}),
            operating_point: "enhanced",
            enable_partials: true,
            max_delay: 1.0,
            conversation_config: { end_of_utterance_silence_trigger: 0.5 },
          },
        }),
      );
    });
    this.ws.on("message", (raw, isBinary) => {
      if (isBinary) return;
      this.onMessage(raw.toString());
    });
    this.ws.on("error", (e) => this.h.onError(e instanceof Error ? e : new Error(String(e))));
    this.ws.on("close", (code, reason) => {
      if (!this.closed) this.h.onError(new Error(`Speechmatics 連線中斷（${code} ${reason.toString()}）`));
      this.h.onClose?.();
    });
  }

  get audioSeconds() {
    return this.samples / SAMPLE_RATE;
  }

  private emit() {
    const text = this.parts.join("").replace(/\s+/g, " ").trim();
    if (text) this.h.onFinal({ text, startMs: this.utterStart ?? 0, endMs: this.utterEnd });
    this.parts = [];
    this.utterStart = null;
  }

  private onMessage(s: string) {
    let m: Msg;
    try {
      m = JSON.parse(s);
    } catch {
      return;
    }
    switch (m.message) {
      case "RecognitionStarted":
        this.started = true;
        for (const b of this.queue) this.sendAudio(b);
        this.queue = [];
        break;
      case "AddPartialTranscript":
        if (m.metadata?.transcript) this.h.onPartial?.(this.parts.join("") + m.metadata.transcript);
        break;
      case "AddTranscript": {
        const t = m.metadata?.transcript ?? "";
        if (t.trim()) {
          if (this.utterStart == null) this.utterStart = (m.metadata?.start_time ?? 0) * 1000;
          this.utterEnd = (m.metadata?.end_time ?? 0) * 1000;
          this.parts.push(t);
        }
        break;
      }
      case "EndOfUtterance":
        if (this.parts.length) this.emit();
        break;
      case "EndOfTranscript":
        if (this.parts.length) this.emit();
        this.ws.close();
        break;
      case "Error":
        this.h.onError(new Error(`Speechmatics 錯誤：${m.type ?? ""} ${m.reason ?? ""}`));
        break;
    }
  }

  private sendAudio(b: Buffer) {
    this.seq++;
    this.ws.send(b);
  }

  write(pcm16: Buffer) {
    if (this.closed) return;
    this.samples += Math.floor(pcm16.length / 2);
    if (this.started && this.ws.readyState === WebSocket.OPEN) this.sendAudio(pcm16);
    else this.queue.push(pcm16);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.ws.readyState === WebSocket.OPEN && this.started) {
      this.ws.send(JSON.stringify({ message: "EndOfStream", last_seq_no: this.seq }));
      setTimeout(() => this.ws.close(), 3000);
    } else this.ws.terminate();
  }
}

export class SpeechmaticsStt implements SttProvider {
  readonly name = "speechmatics";
  readonly ratesKey = "speechmatics";
  constructor(private apiKey = process.env.SPEECHMATICS_API_KEY, private url = process.env.SPEECHMATICS_RT_URL || "wss://eu.rt.speechmatics.com/v2") {
    if (!apiKey) throw new Error("SPEECHMATICS_API_KEY 未設定");
  }
  open(opts: { language: SttLanguage; channel: "other" | "self"; handlers: SttHandlers }): SttStream {
    return new SpeechmaticsStream(this.apiKey!, opts.language, opts.handlers, this.url);
  }
}
