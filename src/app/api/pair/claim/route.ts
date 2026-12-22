// 手機輸入或掃描配對碼：不需要登入。成功後換到只能觀看該場提示卡的權杖；配對碼立即失效。
import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/server/admin";
import { signViewerToken } from "@/server/tokens";
import { clientIp, rateHit } from "@/lib/rate-limit";

// 每個 IP 每分鐘 10 次；不分 IP 的全站上限每分鐘 120 次（防止偽造來源 IP 大量猜碼）
const PAIR_LIMIT_PER_IP = 10;
const PAIR_LIMIT_GLOBAL = Number(process.env.PAIR_LIMIT_GLOBAL || 120);

export async function POST(req: NextRequest) {
  const db = adminClient();
  const ipOk = await rateHit(db, `pair:${clientIp(req.headers)}`, PAIR_LIMIT_PER_IP, 60);
  const allOk = ipOk && (await rateHit(db, "pair:all", PAIR_LIMIT_GLOBAL, 60));
  if (!ipOk || !allOk) return NextResponse.json({ error: "嘗試次數太多，請一分鐘後再試" }, { status: 429 });
  const body = await req.json().catch(() => null);
  const code = String(body?.code ?? "").replace(/\D/g, "");
  if (code.length !== 6) return NextResponse.json({ error: "請輸入 6 位數配對碼" }, { status: 400 });
  const now = new Date().toISOString();
  // 以單一條件式更新搶下這組碼：未使用且未過期才會成功，避免兩支手機同時用同一組碼
  const { data } = await db.from("pairing_codes").update({ used_at: now }).eq("code", code).is("used_at", null).gt("expires_at", now).select("session_id").maybeSingle();
  if (!data) return NextResponse.json({ error: "配對碼無效、已使用或已過期。請在電腦上重新產生。" }, { status: 410 });
  const { data: s } = await db.from("sessions").select("status").eq("id", data.session_id).maybeSingle();
  if (!s || s.status !== "active") return NextResponse.json({ error: "這場面試協助已結束" }, { status: 410 });
  return NextResponse.json({ viewerToken: signViewerToken(data.session_id), sessionId: data.session_id });
}
