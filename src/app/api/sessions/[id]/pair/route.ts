// 產生手機第二螢幕的一次性配對碼（5 分鐘內有效，用過即失效）
import { NextResponse, type NextRequest } from "next/server";
import { apiUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { newPairingCode } from "@/server/tokens";

const PAIR_TTL_MS = 5 * 60_000;

export async function POST(_req: NextRequest, ctx: RouteContext<"/api/sessions/[id]/pair">) {
  const { id } = await ctx.params;
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "請先登入" }, { status: 401 });
  const db = adminClient();
  const { data: s } = await db.from("sessions").select("id,user_id,status").eq("id", id).maybeSingle();
  if (!s || s.user_id !== u.user.id) return NextResponse.json({ error: "找不到場次" }, { status: 404 });
  if (s.status !== "active") return NextResponse.json({ error: "場次已結束" }, { status: 409 });
  // 同一場次舊的未使用配對碼一律作廢
  await db.from("pairing_codes").delete().eq("session_id", id).is("used_at", null);
  const expiresAt = new Date(Date.now() + PAIR_TTL_MS).toISOString();
  for (let i = 0; i < 5; i++) {
    const code = newPairingCode();
    const { error } = await db.from("pairing_codes").insert({ code, session_id: id, user_id: u.user.id, expires_at: expiresAt });
    if (!error) return NextResponse.json({ code, expiresAt });
    if (!/duplicate|unique/i.test(error.message)) break;
    // 碼撞到別人的：先清掉已過期的再重試
    await db.from("pairing_codes").delete().lt("expires_at", new Date().toISOString());
  }
  return NextResponse.json({ error: "無法產生配對碼，請再試一次" }, { status: 500 });
}
