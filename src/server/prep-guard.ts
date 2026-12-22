// 準備類的 AI 功能（解析履歷與職缺、產生題庫）在呼叫模型前的檢查：
// 當月花費已達上限就不再呼叫（進行中的場次不受影響），並限制每個人的使用頻率。
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadSpend } from "./plans";
import { spendStatus } from "../core/quota";
import { rateHit } from "../lib/rate-limit";

export const PREP_LIMIT_PER_HOUR = 30;

export async function prepGuard(db: SupabaseClient, userId: string): Promise<string | null> {
  if (spendStatus(await loadSpend(db)).overCap) return "本月的服務花費已達上限，暫時無法使用 AI 準備功能（已開始的面試不受影響）。";
  if (!(await rateHit(db, `prep:${userId}`, PREP_LIMIT_PER_HOUR, 3600))) return "AI 準備功能使用太頻繁，請一小時後再試。";
  return null;
}
