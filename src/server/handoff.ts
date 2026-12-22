// Mac 版登入交接用的一次性代碼：2 分鐘有效、只能用一次，而且綁定 Mac 版發起登入時的 state。
import type { SupabaseClient } from "@supabase/supabase-js";
import { hashHandoffState, newHandoffCode } from "./tokens";

export const HANDOFF_TTL_MS = 2 * 60_000;

export async function createHandoff(db: SupabaseClient, userId: string, state: string, now = Date.now()): Promise<string> {
  const code = newHandoffCode();
  // 同一個人未使用的舊代碼作廢
  await db.from("desktop_handoffs").delete().eq("user_id", userId).is("used_at", null);
  const { error } = await db.from("desktop_handoffs").insert({ code, user_id: userId, state_hash: hashHandoffState(state), expires_at: new Date(now + HANDOFF_TTL_MS).toISOString() });
  if (error) throw error;
  return code;
}
