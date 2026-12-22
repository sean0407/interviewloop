// 瀏覽器端量測的延遲（例如語音模擬「停止說話到聽到面試官第一個音」）寫入場次指標。
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { recordMetric } from "@/server/sessions";

const ALLOWED = ["mock_voice_reply_ms", "client_card_render_ms"] as const;
const Body = z.object({ name: z.enum(ALLOWED), value: z.number().min(0).max(600_000), meta: z.record(z.string(), z.unknown()).optional() });

export async function POST(req: NextRequest, ctx: RouteContext<"/api/sessions/[id]/metric">) {
  const { id } = await ctx.params;
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "請先登入" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  const db = adminClient();
  const { data: s } = await db.from("sessions").select("user_id").eq("id", id).maybeSingle();
  if (!s || s.user_id !== u.user.id) return NextResponse.json({ error: "找不到場次" }, { status: 404 });
  await recordMetric(db, { sessionId: id, userId: u.user.id, name: p.data.name, value: Math.round(p.data.value), meta: p.data.meta });
  return NextResponse.json({ ok: true });
}
