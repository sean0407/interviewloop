"use server";
// 場次相關：把被問到的題目加入題庫、刪除單場紀錄、回饋「提示有沒有幫助」。
import { revalidatePath } from "next/cache";
import { sayError } from "@/core/say-error";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { addQuestion } from "@/app/app/jobs/actions";
import { endSession } from "@/server/sessions";

export async function addAskedToBank(sessionId: string, question: string): Promise<{ error: string | null }> {
  await requireProfile();
  const supabase = await createClient();
  const { data: s } = await supabase.from("sessions").select("job_id").eq("id", sessionId).maybeSingle();
  if (!s) return { error: "找不到場次" };
  const r = await addQuestion(s.job_id, question, "live_asked");
  revalidatePath(`/app/sessions/${sessionId}`);
  return r;
}

export async function deleteSession(sessionId: string): Promise<{ error: string | null }> {
  const { user } = await requireProfile();
  const supabase = await createClient();
  const { data: s } = await supabase.from("sessions").select("id,job_id,recording_path,status").eq("id", sessionId).maybeSingle();
  if (!s) return { error: "找不到這場紀錄，請重新整理頁面。" };
  const db = adminClient();
  // 進行中的場次先結算（用量記入帳本），再刪除
  if (s.status === "active") await endSession(db, s.id, 0);
  // 自己的錄音檔一併刪除；逐字稿、提示卡、指標以外鍵連動刪除。由伺服器執行，使用者不能直接刪資料表。
  if (s.recording_path) {
    const { error: rmErr } = await db.storage.from("recordings").remove([s.recording_path]);
    if (rmErr) return { error: sayError(rmErr, "沒有刪除成功，請再試一次。") };
  }
  const { error: delErr } = await db.from("sessions").delete().eq("id", sessionId).eq("user_id", user.id);
  if (delErr) return { error: sayError(delErr, "沒有刪除成功，請再試一次。") };
  revalidatePath(`/app/jobs/${s.job_id}`);
  revalidatePath("/app/history");
  redirect(`/app/jobs/${s.job_id}`);
}

export async function sessionFeedback(sessionId: string, helpful: boolean) {
  const { user } = await requireProfile();
  await adminClient().from("sessions").update({ feedback_helpful: helpful }).eq("id", sessionId).eq("user_id", user.id);
  revalidatePath(`/app/sessions/${sessionId}`);
}
