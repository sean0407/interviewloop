// 開一場即時協助或模擬面試。額度、試用期限、當月花費上限全部在這裡（伺服器端）判斷。
import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { endStaleSessions, startSession } from "@/server/sessions";
import { generateReport } from "@/server/report";

const Body = z.object({
  jobId: z.string().uuid(),
  kind: z.enum(["live", "mock"]),
  mode: z.enum(["text", "voice"]).optional(),
  language: z.enum(["zh", "en"]).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export async function POST(req: NextRequest) {
  const u = await apiUser();
  if (!u) return NextResponse.json({ error: "請先登入" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "參數錯誤" }, { status: 400 });
  const db = adminClient();
  if (parsed.data.kind === "live") {
    const { data: prof } = await db.from("profiles").select("live_rules_accepted_at").eq("id", u.user.id).maybeSingle();
    if (!prof?.live_rules_accepted_at) {
      return NextResponse.json({ error: "開始即時協助前，請先閱讀並同意使用規範。", reason: "rules" }, { status: 403 });
    }
  }
  const stale = await endStaleSessions(db, u.user.id);
  if (stale.length) after(async () => {
    for (const id of stale) await generateReport(adminClient(), id);
  });
  const r = await startSession(db, { userId: u.user.id, ...parsed.data });
  if (!r.ok) {
    const prev = r.endedPrevious ?? [];
    if (prev.length) after(async () => {
      for (const id of prev) await generateReport(adminClient(), id);
    });
    const status = r.reason === "not_found" ? 404 : r.reason === "already_active" ? 409 : r.reason === "bad_request" ? 400 : 402;
    return NextResponse.json({ error: r.message, reason: r.reason, pricingUrl: "/pricing" }, { status });
  }
  // 被新場次取代而結束的舊場次（例如另一個分頁）：照樣產生報告
  if (r.endedPrevious.length) after(async () => {
    for (const id of r.endedPrevious) await generateReport(adminClient(), id);
  });
  return NextResponse.json(r);
}
