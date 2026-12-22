// 這一場要用哪一家語音辨識：管理頁的選擇優先，沒選過就用環境變數 STT_PROVIDER。
// STT_PROVIDER=fake 時一律用假服務，管理頁的選擇不會讓開發與測試環境花到錢。
import { providerName } from "../provider-env";

export const STT_CHOICES = [
  { id: "openai", name: "OpenAI", model: "gpt-live-transcribe", keyVar: "OPENAI_API_KEY" },
  { id: "deepgram", name: "Deepgram", model: "Nova-3", keyVar: "DEEPGRAM_API_KEY" },
] as const;
export type SttChoice = (typeof STT_CHOICES)[number]["id"];

type Env = Record<string, string | undefined>;

export function resolveStt(setting: string | null | undefined, env: Env = process.env): SttChoice | "fake" {
  const base = providerName("STT_PROVIDER", env) as SttChoice | "fake";
  if (base === "fake") return "fake";
  const want = STT_CHOICES.find((c) => c.id === setting)?.id ?? base;
  // 選到的那家沒有金鑰：改用有金鑰的另一家，不讓面試開不起來。兩家都沒有就照原選擇，由建立服務時報錯
  return hasKey(want, env) ? want : (STT_CHOICES.find((c) => hasKey(c.id, env))?.id ?? want);
}

export function hasKey(id: SttChoice, env: Env = process.env): boolean {
  return Boolean(env[STT_CHOICES.find((c) => c.id === id)!.keyVar]?.trim());
}

/** 能不能切換到這一家：要有金鑰。假服務模式不連外，可以先選好 */
export function sttReady(id: SttChoice, env: Env = process.env): boolean {
  return providerName("STT_PROVIDER", env) === "fake" || hasKey(id, env);
}

/** 用量紀錄的計價名稱（例如 deepgram-multi）轉成畫面上的服務名稱 */
export function sttLabel(ratesKey: string): string {
  return STT_CHOICES.find((c) => ratesKey === c.id || ratesKey.startsWith(`${c.id}-`))?.name ?? (ratesKey === "fake" ? "假服務" : ratesKey);
}
