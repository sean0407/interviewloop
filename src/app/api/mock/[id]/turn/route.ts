// 模擬面試的一輪：送出回答（或開場時不帶回答）→ 面試官的下一句（語音模式附合成語音）。
import { sayError } from "@/core/say-error";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { runMockTurn } from "@/server/mock";
import { rateHit } from "@/lib/rate-limit";

/** 同一場每分鐘最多幾輪（正常對話遠低於此；擋住重複送出造成的模型花費） */
const MOCK_TURNS_PER_MIN = 30;
/** 一輪處理的鎖：超過這個時間視為上一輪已中斷，可以重新取得 */
const TURN_LOCK_STALE_MS = 60_000;

const Body = z.object({ answer: z.string().max(4000).optional(), end: z.boolean().optional() });

export async function POST(req: NextRequest, ctx: RouteContext<"/api/mock/[id]/turn">) {
  const { id } = await ctx.params;
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "請先登入" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  const db = adminClient();
  const { data: row } = await db.from("sessions").select("*").eq("id", id).maybeSingle();
  let s = row;
  if (!s || s.user_id !== u.user.id || s.kind !== "mock") return NextResponse.json({ error: "找不到場次" }, { status: 404 });
  if (s.status !== "active") return NextResponse.json({ error: "這場模擬面試已結束", done: true }, { status: 409 });
  // 同一場一次只處理一輪：用條件更新取得鎖，避免同時送出時重複呼叫模型、逐字稿順序錯亂。
  // 「結束」不需要鎖也不受次數上限（結束本身是原子操作），使用者隨時都能結束。
  const locked = !parsed.data.end;
  const lockAt = new Date().toISOString();
  if (locked) {
    if (!(await rateHit(db, `mock:${id}`, MOCK_TURNS_PER_MIN, 60))) {
      return NextResponse.json({ error: "送出太頻繁，請稍等再送。" }, { status: 429 });
    }
    const stale = new Date(Date.now() - TURN_LOCK_STALE_MS).toISOString();
    const { data: got } = await db
      .from("sessions")
      .update({ turn_lock_at: lockAt })
      .eq("id", id)
      .or(`turn_lock_at.is.null,turn_lock_at.lt."${stale}"`)
      .select("*");
    if (!got?.length) return NextResponse.json({ error: "上一句還在處理中，請稍等。", busy: true }, { status: 429 });
    s = got[0]; // 取得鎖之後的最新內容（上一輪可能剛更新過）
  }
  try {
    if (s.status !== "active") return NextResponse.json({ error: "這場模擬面試已結束", done: true }, { status: 409 });
    return NextResponse.json(await runMockTurn(db, s, parsed.data));
  } catch (e) {
    return NextResponse.json({ error: sayError(e, "面試官暫時沒有回應，請再送一次。") }, { status: 503 });
  } finally {
    // 只放開自己的鎖：上一輪逾時被下一輪取代時，不會把下一輪的鎖清掉
    if (locked) await db.from("sessions").update({ turn_lock_at: null }).eq("id", id).eq("turn_lock_at", lockAt);
  }
}
