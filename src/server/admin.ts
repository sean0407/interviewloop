// 伺服器專用的資料庫連線（service role，不受列級安全性限制）。
// 只能在伺服器端使用：Next.js 的路由與即時協助伺服器。不要從瀏覽器的程式碼引用。
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

export function adminClient(): SupabaseClient {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY 未設定");
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cached;
}

export async function logError(entry: { sessionId?: string | null; userId?: string | null; source: string; message: string }) {
  try {
    await adminClient()
      .from("error_events")
      .insert({ session_id: entry.sessionId ?? null, user_id: entry.userId ?? null, source: entry.source, message: entry.message.slice(0, 2000) });
  } catch {
    // 寫錯誤紀錄失敗時不要再丟出錯誤
  }
}
