// 要載入的網站位址：環境變數 INTERVIEWLOOP_URL ＞ 使用者設定檔 ＞ 預設本機開發網址。
// 金鑰一律留在伺服器端，這個程式裡沒有任何金鑰。
import fs from "node:fs";
import path from "node:path";

export const PROTOCOL = "interviewloop";
export const DEFAULT_URL = "http://localhost:3100";

export function appUrl(userDataDir: string): string {
  const env = process.env.INTERVIEWLOOP_URL;
  if (env) return env.replace(/\/$/, "");
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(userDataDir, "config.json"), "utf8"));
    if (typeof cfg.url === "string" && /^https?:\/\//.test(cfg.url)) return cfg.url.replace(/\/$/, "");
  } catch {
    /* 沒有設定檔就用預設 */
  }
  return DEFAULT_URL;
}

export function sameOrigin(url: string | undefined, base: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

/** interviewloop://auth?code=XXXX → XXXX；格式不對回傳 null */
export function parseDeepLink(url: string): { code: string } | null {
  try {
    const u = new URL(url);
    if (u.protocol !== `${PROTOCOL}:`) return null;
    if (u.hostname !== "auth" && u.pathname.replace(/^\/+/, "") !== "auth") return null;
    const code = u.searchParams.get("code") ?? "";
    return /^[A-Za-z0-9_-]{16,64}$/.test(code) ? { code } : null;
  } catch {
    return null;
  }
}
