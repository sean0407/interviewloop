// Google 登入完成後的回呼：以授權碼換登入狀態，再導向原本要去的頁面。
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const nextParam = url.searchParams.get("next") ?? "/app";
  const next = safeNext(nextParam);
  if (!code) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("登入沒有完成，請再試一次")}`, url.origin));
  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("登入失敗：" + error.message)}`, url.origin));
  return NextResponse.redirect(new URL(next, url.origin));
}
