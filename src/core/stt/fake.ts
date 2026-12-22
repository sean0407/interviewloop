// 假的語音辨識：以音量偵測一段話的開始與結束，結束時輸出預先寫好的示範句子。
// 用途是本機展示與測試整條管線；它不會真的辨識內容。
import { rms, SAMPLE_RATE, type SttHandlers, type SttLanguage, type SttProvider, type SttStream } from "./types";

const DEMO: Record<"other" | "self", Record<SttLanguage, string[]>> = {
  other: {
    zh: ["請先簡單自我介紹。", "你在上一份工作中最有成就感的一件事是什麼？", "那你在這個專案裡具體負責哪一部分？", "如果主管給你的期限明顯不夠，你會怎麼做？", "你有什麼想問我們的嗎？"],
    en: ["Please briefly introduce yourself.", "Tell me about a project you are proud of.", "What exactly was your role in that project?", "What would you do if a deadline was unrealistic?", "Do you have any questions for us?"],
  },
  self: {
    zh: ["（假語音辨識）這是我自己的回答，示範用的文字。"],
    en: ["(Fake speech recognition) This is my own answer, demo text."],
  },
};

const THRESHOLD = 0.02;
const MIN_SPEECH_MS = 300;
const END_SILENCE_MS = 700;

class FakeStream implements SttStream {
  private samples = 0;
  private speechStart: number | null = null;
  private lastVoice = 0;
  private idx = 0;
  private closed = false;
  private finish!: () => void;
  readonly drained = new Promise<void>((r) => (this.finish = r));

  constructor(
    private lines: string[],
    private h: SttHandlers,
  ) {}

  get audioSeconds() {
    return this.samples / SAMPLE_RATE;
  }

  write(pcm16: Buffer) {
    if (this.closed) return;
    const nowMs = (this.samples / SAMPLE_RATE) * 1000;
    this.samples += Math.floor(pcm16.length / 2);
    const endMs = (this.samples / SAMPLE_RATE) * 1000;
    const loud = rms(pcm16) > THRESHOLD;
    if (loud) {
      if (this.speechStart == null) this.speechStart = nowMs;
      this.lastVoice = endMs;
      this.h.onPartial?.("…");
    } else if (this.speechStart != null && endMs - this.lastVoice >= END_SILENCE_MS) {
      const dur = this.lastVoice - this.speechStart;
      if (dur >= MIN_SPEECH_MS) {
        const text = this.lines[this.idx % this.lines.length];
        this.idx++;
        this.h.onFinal({ text, startMs: this.speechStart, endMs: this.lastVoice });
      }
      this.speechStart = null;
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    // 和真實服務一樣：說到一半就結束時，最後一句晚一點才回來
    setTimeout(() => {
      if (this.speechStart != null && this.lastVoice - this.speechStart >= MIN_SPEECH_MS)
        this.h.onFinal({ text: this.lines[this.idx % this.lines.length], startMs: this.speechStart, endMs: this.lastVoice });
      this.h.onClose?.();
      this.finish();
    }, 50);
  }
}

export class FakeStt implements SttProvider {
  readonly name = "fake";
  ratesKey() {
    return "fake";
  }
  open(opts: { language: SttLanguage; channel: "other" | "self"; handlers: SttHandlers }): SttStream {
    return new FakeStream(DEMO[opts.channel][opts.language], opts.handlers);
  }
}
