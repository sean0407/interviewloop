// 結束場次的備援路徑：即時連線不通時，仍可從網頁結束場次並產生報告。
import { NextResponse, type NextRequest } from "next/server";
import { apiUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { endSession } from "@/server/sessions";
import { generateReport } from "@/server/report";

export async function POST(_req: NextRequest, ctx: RouteContext<"/api/sessions/[id]/end">) {
  const { id } = await ctx.params;
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "請先登入" }, { status: 401 });
  const db = adminClient();
  const { data: s } = await db.from("sessions").select("id,user_id,status,report_status").eq("id", id).maybeSingle();
  if (!s || s.user_id !== u.user.id) return NextResponse.json({ error: "找不到場次" }, { status: 404 });
  const r = await endSession(db, id, 0);
  if (!r.alreadyEnded || s.report_status !== "ready") await generateReport(db, id);
  return NextResponse.json({ ok: true });
}
