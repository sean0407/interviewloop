// Mac 版收到 interviewloop://auth?code=… 後，帶著自己發起登入時的 state 載入這裡：一次性代碼換成登入狀態（寫入程式視窗自己的 cookie），再進入網站。
import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/server/admin";
import { createClient } from "@/lib/supabase/server";
import { clientIp, rateHit } from "@/lib/rate-limit";
import { HANDOFF_STATE_RE, hashHandoffState } from "@/server/tokens";

function fail(origin: string, code: "too_many" | "link_invalid" | "link_used" | "failed") {
  return NextResponse.redirect(new URL(`/login?error=${code}`, origin));
}

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const db = adminClient();
  if (!(await rateHit(db, `handoff:${clientIp(req.headers)}`, 20, 60))) return fail(origin, "too_many");
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const state = req.nextUrl.searchParams.get("state") ?? "";
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(code) || !HANDOFF_STATE_RE.test(state)) return fail(origin, "link_invalid");
  const now = new Date().toISOString();
  // 未使用、未過期、而且是這個程式自己發起的登入（state 相符）才換得到；同時標記為已使用。
  // 別人做的 interviewloop:// 連結（帶他自己帳號的代碼）會因為 state 不符而失敗，不會把程式登入成別人的帳號。
  const { data: h } = await db
    .from("desktop_handoffs")
    .update({ used_at: now })
    .eq("code", code)
    .eq("state_hash", hashHandoffState(state))
    .is("used_at", null)
    .gt("expires_at", now)
    .select("user_id")
    .maybeSingle();
  if (!h) return fail(origin, "link_used");
  const { data: u } = await db.auth.admin.getUserById(h.user_id);
  if (!u?.user?.email) return fail(origin, "failed");
  const { data: link, error } = await db.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  if (error || !link?.properties?.hashed_token) return fail(origin, "failed");
  const supabase = await createClient();
  const { error: e2 } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (e2) {
    console.error("Mac 版登入失敗", e2.message);
    return fail(origin, "failed");
  }
  return NextResponse.redirect(new URL("/app", origin));
}
