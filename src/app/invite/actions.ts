"use server";
import { redirect } from "next/navigation";
import { inviteProblem, INVITE_MESSAGES } from "@/core/invite";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";
import { adminClient } from "@/server/admin";

export async function redeemInvite(_prev: { error: string | null; code: string }, form: FormData): Promise<{ error: string | null; code: string }> {
  const supabase = await createClient();
  const typed = String(form.get("code") ?? "").slice(0, 100);
  const code = typed.trim().toUpperCase();
  const fail = (error: string) => ({ error, code: typed });
  const nextParam = String(form.get("next") ?? "/app");
  const { data, error } = await supabase.rpc("redeem_invite", { p_code: code });
  if (error) return fail("帳號沒有建立成功，請再按一次。");
  if (data === "invalid_code") {
    // 能不能用由資料庫判斷；這裡只在被拒絕後查原因。輸入次數已由資料庫限制，不能用來猜碼
    const { data: row, error: e2 } = await adminClient().from("invite_codes").select("disabled,expires_at,uses,max_uses").eq("code", code).maybeSingle();
    if (e2) return fail("邀請碼無效，請確認後再按一次。");
    return fail(INVITE_MESSAGES[inviteProblem(row, new Date())]);
  }
  if (data !== "ok" && data !== "already_registered") return fail(INVITE_MESSAGES[data as string] ?? "帳號沒有建立成功，請再按一次。");
  redirect(safeNext(nextParam));
}
