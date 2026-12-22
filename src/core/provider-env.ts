// 讀取服務切換的環境變數。開發與測試沒設定時用假實作；正式建置一定要明確設定，
// 避免漏設時靜默改用假資料，讓使用者拿到假的提示。設定值拼錯（不在清單內）一律報錯。
export const PROVIDERS = {
  AI_PROVIDER: ["claude", "fake"],
  STT_PROVIDER: ["deepgram", "speechmatics", "fake"],
  TTS_PROVIDER: ["azure", "fake"],
  VISION_PROVIDER: ["claude", "fake"],
} as const;

export function providerName(envName: keyof typeof PROVIDERS, env: Record<string, string | undefined> = process.env): string {
  const v = env[envName]?.trim().toLowerCase();
  if (v) {
    if (!(PROVIDERS[envName] as readonly string[]).includes(v)) {
      throw new Error(`${envName}=${v} 不是可用的服務（可用：${PROVIDERS[envName].join("、")}）`);
    }
    return v;
  }
  if (env.NODE_ENV === "production") throw new Error(`${envName} 未設定：正式環境必須明確指定服務（fake 只用於開發與測試）`);
  return "fake";
}
