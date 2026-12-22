// 錄音保存：只有使用者自己的聲音、只在使用者開啟設定時保存，場次結束滿 30 天由排程刪除。逐字稿與報告保留。
import type { SupabaseClient } from "@supabase/supabase-js";

export const RECORDING_RETENTION_DAYS = 30;

export function recordingExpiry(endedAt: Date): Date {
  return new Date(endedAt.getTime() + RECORDING_RETENTION_DAYS * 86400_000);
}

/** 刪除到期的錄音檔，回傳刪除的場次數 */
export async function purgeExpiredRecordings(db: SupabaseClient, now = new Date()): Promise<{ purged: number; errors: string[] }> {
  const errors: string[] = [];
  let purged = 0;
  for (;;) {
    const { data, error } = await db
      .from("sessions")
      .select("id,recording_path")
      .not("recording_path", "is", null)
      .lte("recording_expires_at", now.toISOString())
      .limit(200);
    if (error) {
      errors.push(error.message);
      break;
    }
    if (!data?.length) break;
    const paths = data.map((s) => s.recording_path as string);
    const { error: rmErr } = await db.storage.from("recordings").remove(paths);
    if (rmErr) {
      errors.push(rmErr.message);
      break;
    }
    const ids = data.map((s) => s.id);
    const { error: upErr } = await db.from("sessions").update({ recording_path: null, recording_expires_at: null }).in("id", ids);
    if (upErr) {
      errors.push(upErr.message);
      break;
    }
    purged += ids.length;
    if (data.length < 200) break;
  }
  return { purged, errors };
}
