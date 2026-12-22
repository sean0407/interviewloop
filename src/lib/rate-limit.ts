// 頻率限制：計數存在資料庫（rate_hit 函式），部署成多台或無伺服器函式時也共用同一份計數。
import type { SupabaseClient } from "@supabase/supabase-js";

/** 記一次嘗試；回傳是否仍在上限內。資料庫出錯時拒絕（寧可擋下也不放行猜測）。 */
export async function rateHit(db: SupabaseClient, key: string, limit: number, windowSec: number): Promise<boolean> {
  const { data, error } = await db.rpc("rate_hit", { p_key: key, p_limit: limit, p_window_sec: windowSec });
  if (error) return false;
  return data === true;
}

/**
 * 來源 IP。部署平台（例如 Vercel）會自己設定 x-forwarded-for 的第一段；自架時要確認反向代理會覆寫這個標頭，
 * 否則可被偽造——所以猜測類的入口另外有不分 IP 的全站上限。
 */
export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip") || "local";
}
