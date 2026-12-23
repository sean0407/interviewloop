"use server";
// 個人設定：提示顯示方式、英文面試的中文輔助、是否保存自己的錄音、使用規範確認。
import { sayError } from "@/core/say-error";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";

const Patch = z
  .object({
    display_mode: z.enum(["points", "full"]),
    zh_assist: z.boolean(),
    save_own_audio: z.boolean(),
  })
  .partial();

export async function updateSettings(patch: z.infer<typeof Patch>): Promise<{ error: string | null }> {
  const p = Patch.safeParse(patch);
  if (!p.success) return { error: "設定格式錯誤" };
  return merge(p.data);
}

export async function acceptLiveRules(): Promise<{ error: string | null }> {
  const user = await getUser();
  if (!user) return { error: "請先登入" };
  // 同意時間記在使用者不能自己改的欄位，開即時協助時由伺服器檢查
  const { error } = await adminClient()
    .from("profiles")
    .update({ live_rules_accepted_at: new Date().toISOString() })
    .eq("id", user.id)
    .is("live_rules_accepted_at", null);
  return { error: error ? sayError(error, "沒有儲存成功，請再試一次。") : null };
}

async function merge(patch: Record<string, unknown>): Promise<{ error: string | null }> {
  const user = await getUser();
  if (!user) return { error: "請先登入" };
  // 以使用者自己的權限更新（列級安全性只允許改自己的 settings 欄位）
  const supabase = await createClient();
  const { data: cur, error: e1 } = await supabase.from("profiles").select("settings").eq("id", user.id).single();
  if (e1) return { error: sayError(e1, "沒有儲存成功，請再試一次。") };
  const { error } = await supabase
    .from("profiles")
    .update({ settings: { ...(cur.settings ?? {}), ...patch } })
    .eq("id", user.id);
  if (error) return { error: sayError(error, "沒有儲存成功，請再試一次。") };
  revalidatePath("/app/settings");
  return { error: null };
}
