// 上傳使用者自己的錄音（只有開啟「保存自己的錄音」才收）。對方的聲音沒有任何上傳路徑。
import { NextResponse } from "next/server";
import { apiUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { recordingExpiry } from "@/server/retention";

const MAX_BYTES = 200 * 1024 * 1024;
const EXT: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg" };

export async function POST(req: Request, ctx: RouteContext<"/api/sessions/[id]/recording">) {
  const { id } = await ctx.params;
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "請先登入" }, { status: 401 });
  if (!u.profile.settings?.save_own_audio) return NextResponse.json({ error: "你沒有開啟保存自己的錄音" }, { status: 403 });
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = EXT[type];
  if (!ext) return NextResponse.json({ error: "不支援的音訊格式" }, { status: 415 });
  // 一定要有 Content-Length（瀏覽器上傳 Blob 都會帶），先檢查大小再讀內容，不讓超大或不明長度的上傳吃滿記憶體
  const declared = Number(req.headers.get("content-length") ?? NaN);
  if (!Number.isFinite(declared) || declared <= 0) return NextResponse.json({ error: "缺少檔案大小" }, { status: 411 });
  if (declared > MAX_BYTES) return NextResponse.json({ error: "錄音檔太大" }, { status: 413 });
  const db = adminClient();
  const { data: s } = await db.from("sessions").select("id,user_id,status,ended_at,recording_path").eq("id", id).eq("user_id", u.user.id).maybeSingle();
  if (!s) return NextResponse.json({ error: "找不到場次" }, { status: 404 });
  // 結束超過 15 分鐘的場次不再收錄音
  if (s.status === "ended" && s.ended_at && Date.now() - new Date(s.ended_at).getTime() > 15 * 60_000) {
    return NextResponse.json({ error: "場次已結束太久" }, { status: 409 });
  }
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return NextResponse.json({ error: "沒有錄音內容" }, { status: 400 });
  if (buf.length > MAX_BYTES || buf.length > declared) return NextResponse.json({ error: "錄音檔太大" }, { status: 413 });
  const path = `${u.user.id}/${s.id}.${ext}`;
  const { error } = await db.storage.from("recordings").upload(path, buf, { contentType: type, upsert: true });
  if (error) return NextResponse.json({ error: "上傳失敗" }, { status: 500 });
  if (s.recording_path && s.recording_path !== path) await db.storage.from("recordings").remove([s.recording_path]);
  // 場次還在進行時先暫定從現在起算，場次結束時（endSession）改成從結束時間起算
  const expires = recordingExpiry(s.ended_at ? new Date(s.ended_at) : new Date());
  await db.from("sessions").update({ recording_path: path, recording_expires_at: expires.toISOString() }).eq("id", s.id);
  return NextResponse.json({ ok: true, expiresAt: expires.toISOString() });
}
