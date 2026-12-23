// Google 登入完成後的回呼：以授權碼換登入狀態，再導向原本要去的頁面。
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const nextParam = url.searchParams.get("next") ?? "/app";
  const next = safeNext(nextParam);
  if (!code) return NextResponse.redirect(new URL("/login?error=cancelled", url.origin));
  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error("登入回呼失敗", error.message);
    return NextResponse.redirect(new URL("/login?error=failed", url.origin));
  }
  return NextResponse.redirect(new URL(next, url.origin));
}
