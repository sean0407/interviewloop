// 真實服務需要的金鑰清單與檢查。只回報有或沒有，任何地方都不輸出內容。
export type ServiceId = "claude" | "deepgram" | "speechmatics" | "azure" | "google";

export const SERVICES: { id: ServiceId; name: string; vars: string[]; usedFor: string; guide: string }[] = [
  { id: "claude", name: "Claude", vars: ["ANTHROPIC_API_KEY"], usedFor: "題庫、即時提示、模擬面試官、報告、截圖讀題", guide: "第 1 節" },
  { id: "deepgram", name: "Deepgram", vars: ["DEEPGRAM_API_KEY"], usedFor: "語音辨識（兩家實測後選一家）", guide: "第 2a 節" },
  { id: "speechmatics", name: "Speechmatics", vars: ["SPEECHMATICS_API_KEY"], usedFor: "語音辨識（兩家實測後選一家）", guide: "第 2b 節" },
  { id: "azure", name: "Azure 語音合成", vars: ["AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"], usedFor: "語音模擬面試的面試官聲音", guide: "第 3 節" },
  { id: "google", name: "Google 登入", vars: ["SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID", "SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET"], usedFor: "正式的登入方式", guide: "第 4 節" },
];

/** 會花錢、含有秘密的變數（錯誤訊息輸出前要遮掉） */
const SECRET_VARS = [...SERVICES.flatMap((s) => s.vars).filter((v) => v !== "AZURE_SPEECH_REGION"), "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"];

type Env = Record<string, string | undefined>;
export type KeyStatus = { id: ServiceId; name: string; vars: { name: string; present: boolean }[]; ready: boolean; usedFor: string; guide: string };

/** 實測只准用 .env.local 裡的金鑰：終端機環境裡同名的變數（可能是別的用途的金鑰）一律不採用 */
export function onlyFileKeys(env: Env, file: Env): Env {
  const out: Env = { ...env, ...file };
  for (const v of SERVICES.flatMap((s) => s.vars)) out[v] = file[v];
  return out;
}

export function checkKeys(env: Env): KeyStatus[] {
  return SERVICES.map(({ id, name, vars, usedFor, guide }) => {
    const list = vars.map((v) => ({ name: v, present: Boolean(env[v]?.trim()) }));
    return { id, name, vars: list, ready: list.every((v) => v.present), usedFor, guide };
  });
}

/** 只由名稱與有無組成，不會帶到任何值 */
export function formatKeys(list: KeyStatus[]): string {
  const lines = list.flatMap((s) => [`${s.ready ? "✓" : "✗"} ${s.name}：${s.usedFor}`, ...s.vars.map((v) => `    ${v.name}：${v.present ? "有" : "沒有"}`)]);
  const missing = list.filter((s) => !s.ready);
  lines.push("", missing.length ? `還缺 ${missing.length} 項：${missing.map((s) => `${s.name}（docs/SETUP-KEYS.md ${s.guide}）`).join("、")}` : "需要的金鑰都有了。");
  return lines.join("\n");
}

/** 把錯誤訊息裡可能出現的金鑰內容遮掉（含網址編碼後的樣子） */
export function redact(message: string, env: Env): string {
  let out = message;
  for (const v of SECRET_VARS) {
    const s = env[v]?.trim();
    if (!s) continue;
    for (const form of new Set([s, encodeURIComponent(s)])) out = out.split(form).join("［已遮蔽］");
  }
  return out;
}
