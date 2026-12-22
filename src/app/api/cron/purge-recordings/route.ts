// 每日排程：刪除到期（場次結束滿 30 天）的錄音檔，並清掉超過一天的頻率限制計數（內含 IP）。以 CRON_SECRET 驗證（Vercel Cron 會帶 Authorization: Bearer <CRON_SECRET>）。
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { adminClient, logError } from "@/server/admin";
import { purgeExpiredRecordings } from "@/server/retention";

function authorized(req: Request): boolean {
  const secret = env.cronSecret();
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const db = adminClient();
  const r = await purgeExpiredRecordings(db);
  const { error: rlErr } = await db.from("rate_limits").delete().lt("window_start", new Date(Date.now() - 86400_000).toISOString());
  if (rlErr) r.errors.push(`清除頻率限制紀錄失敗：${rlErr.message}`);
  if (r.errors.length) await logError({ source: "cron.purge-recordings", message: r.errors.join("; ") });
  return NextResponse.json(r, { status: r.errors.length ? 500 : 200 });
}
