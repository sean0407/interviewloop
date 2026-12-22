"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";

const MESSAGES: Record<string, string> = {
  invalid_code: "邀請碼無效、已停用、已過期或已被用完。",
  not_logged_in: "請先登入。",
  too_many: "嘗試次數太多，請 10 分鐘後再試。",
};

export async function redeemInvite(_prev: { error: string | null }, form: FormData): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const code = String(form.get("code") ?? "");
  const nextParam = String(form.get("next") ?? "/app");
  const { data, error } = await supabase.rpc("redeem_invite", { p_code: code });
  if (error) return { error: `建立帳號失敗：${error.message}` };
  if (data !== "ok" && data !== "already_registered") return { error: MESSAGES[data as string] ?? "建立帳號失敗" };
  redirect(safeNext(nextParam));
}
