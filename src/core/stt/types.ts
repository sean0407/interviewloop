// 串流語音辨識的介面。每條聲音（對方／自己）各開一條串流。
// 音訊格式統一為 16 kHz、單聲道、16-bit little-endian PCM。

export type SttLanguage = "zh" | "en";

export type SttFinal = {
  text: string;
  startMs: number; // 相對於串流開始的音訊時間
  endMs: number;
};

export type SttHandlers = {
  onPartial?: (text: string) => void;
  onFinal: (r: SttFinal) => void;
  onError: (err: Error) => void;
  onClose?: () => void;
};

export interface SttStream {
  write(pcm16: Buffer): void;
  /** 結束串流：送出剩餘的結果後關閉 */
  close(): void;
  /** 送進去的音訊秒數，用於計費 */
  readonly audioSeconds: number;
}

export interface SttProvider {
  readonly name: string;
  readonly ratesKey: string;
  open(opts: { language: SttLanguage; channel: "other" | "self"; handlers: SttHandlers }): SttStream;
}

export const SAMPLE_RATE = 16000;

export function rms(pcm16: Buffer): number {
  const n = Math.floor(pcm16.length / 2);
  if (n === 0) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const v = pcm16.readInt16LE(i * 2) / 32768;
    s += v * v;
  }
  return Math.sqrt(s / n);
}
