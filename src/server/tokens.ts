// 手機第二螢幕的觀看權杖：以伺服器密鑰簽章，只能看指定場次的提示卡，不能做其他事。
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

function secret(): string {
  const s = process.env.VIEWER_TOKEN_SECRET;
  if (!s) throw new Error("VIEWER_TOKEN_SECRET 未設定");
  return s;
}

// 有效 2 小時：單場上限 90 分鐘，再留一點重新整理與重連的時間；場次結束後權杖也連不上
export function signViewerToken(sessionId: string, ttlSec = 2 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const body = Buffer.from(JSON.stringify({ sid: sessionId, exp })).toString("base64url");
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyViewerToken(token: string): { sessionId: string } | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expect = createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (typeof p.sid !== "string" || typeof p.exp !== "number" || p.exp < Date.now() / 1000) return null;
    return { sessionId: p.sid };
  } catch {
    return null;
  }
}

/** 6 位數配對碼 */
export function newPairingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** 一次性代碼（Mac 版登入交接用） */
export function newHandoffCode(): string {
  return randomBytes(24).toString("base64url");
}

/** Mac 版發起登入時產生的 state：只存雜湊，交換時比對，確保代碼只能交回發起登入的那個程式 */
export const HANDOFF_STATE_RE = /^[A-Za-z0-9_-]{32,128}$/;
export function hashHandoffState(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}
