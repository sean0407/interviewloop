// 開發環境專用的測試登入。正式建置（NODE_ENV=production）一律回 404，有自動測試確認。
import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { safeNext } from "@/lib/safe-next";

function notFound() {
  return new NextResponse("Not Found", { status: 404 });
}

export async function GET() {
  return notFound();
}

export async function POST(request: NextRequest) {
  if (!env.testLoginEnabled()) return notFound();
  const form = await request.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const nextParam = String(form.get("next") ?? "/app");
  const next = safeNext(nextParam);
  // 只允許虛構網域，避免拿真實信箱建立測試帳號
  if (!/^[a-z0-9._+-]+@example\.test$/.test(email)) return NextResponse.json({ error: "測試登入只接受 @example.test 的虛構信箱" }, { status: 400 });
  const password = createHmac("sha256", process.env.TEST_LOGIN_SECRET || "dev").update(email).digest("hex");
  const admin = adminClient();
  const { error: createErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createErr && !/already|registered|exists/i.test(createErr.message)) return NextResponse.json({ error: createErr.message }, { status: 500 });
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.redirect(new URL(next, request.nextUrl.origin), 303);
}
