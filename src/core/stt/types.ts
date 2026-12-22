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
  /** 整條串流不能用了，要重新開一條 */
  onError: (err: Error) => void;
  /** 只有一句話失敗，串流照常 */
  onWarning?: (message: string) => void;
  onClose?: () => void;
};

export interface SttStream {
  write(pcm16: Buffer): void;
  /** 結束串流：送出剩餘的結果後關閉 */
  close(): void;
  /** close() 之後，等最後幾句的結果都輸出、連線關閉時完成（同步結束的服務沒有這個欄位） */
  readonly drained?: Promise<void>;
  /** 真正送出去的音訊秒數，用於計費 */
  readonly audioSeconds: number;
}

export interface SttProvider {
  readonly name: string;
  /** 計價名稱（pricing.ts 的 STT_RATES） */
  ratesKey(language: SttLanguage): string;
  open(opts: { language: SttLanguage; channel: "other" | "self"; handlers: SttHandlers; /** 公司名、職稱等專有名詞，幫助辨識 */ keywords?: string[] }): SttStream;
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

/** 關鍵字含換行或角括號時，整個設定會被服務拒絕 */
export function cleanKeywords(list: string[] = []): string[] {
  return [...new Set(list.map((k) => k.replace(/[<>\r\n]+/g, " ").trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
}

/** 外部服務的錯誤訊息會存進紀錄、顯示在管理頁：先遮掉金鑰 */
export function safeMessage(message: string, apiKey: string): string {
  const masked = apiKey.length >= 8 ? message.split(apiKey).join("［金鑰］") : message;
  return masked.replace(/sk-[\w*.-]+/g, "［金鑰］").slice(0, 300);
}
