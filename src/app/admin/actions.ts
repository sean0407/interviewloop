"use server";
// 管理頁的寫入動作。每個動作都在伺服器端重新確認管理者身分，再以伺服器權限寫入。
import { revalidatePath } from "next/cache";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { STT_CHOICES, sttReady, type SttChoice } from "@/core/stt/choice";
import { assertAdmin } from "@/lib/auth";
import { adminClient } from "@/server/admin";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function genCode() {
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `IL-${s.slice(0, 4)}-${s.slice(4)}`;
}

/** 日期欄位（YYYY-MM-DD）視為台灣時間當天結束 */
function endOfTaiwanDay(d: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  return new Date(`${d}T23:59:59+08:00`).toISOString();
}

const InviteForm = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{8,32}$/).optional().or(z.literal("")),
  maxUses: z.coerce.number().int().min(1).max(1000),
  expires: z.string().optional(),
  note: z.string().max(100).optional(),
});

export async function createInviteCode(fd: FormData) {
  await assertAdmin();
  const p = InviteForm.parse({ code: fd.get("code") ?? "", maxUses: fd.get("maxUses") ?? 1, expires: fd.get("expires") ?? "", note: fd.get("note") ?? "" });
  const code = p.code || genCode();
  const { error } = await adminClient()
    .from("invite_codes")
    .insert({ code, max_uses: p.maxUses, expires_at: p.expires ? endOfTaiwanDay(p.expires) : null, note: p.note ?? "" });
  if (error) throw new Error(error.code === "23505" ? "這個邀請碼已存在" : error.message);
  revalidatePath("/admin");
}

export async function setInviteDisabled(fd: FormData) {
  await assertAdmin();
  const code = String(fd.get("code") ?? "");
  const disabled = fd.get("disabled") === "1";
  await adminClient().from("invite_codes").update({ disabled }).eq("code", code);
  revalidatePath("/admin");
}

const UserForm = z.object({
  userId: z.uuid(),
  planId: z.string().min(1),
  expires: z.string().optional(),
  expiresOrig: z.string().optional(),
  liveBonus: z.coerce.number().int().min(0).max(100000),
  mockBonus: z.coerce.number().int().min(0).max(100000),
  resetUsage: z.boolean(),
});

export async function updateUserPlan(fd: FormData) {
  await assertAdmin();
  const p = UserForm.parse({
    userId: fd.get("userId"),
    planId: fd.get("planId"),
    expires: fd.get("expires") ?? "",
    expiresOrig: fd.get("expiresOrig") ?? "",
    liveBonus: fd.get("liveBonus") ?? 0,
    mockBonus: fd.get("mockBonus") ?? 0,
    resetUsage: fd.get("resetUsage") === "on",
  });
  const db = adminClient();
  const { data: plan } = await db.from("plan_configs").select("id,duration_days").eq("id", p.planId).maybeSingle();
  if (!plan) throw new Error("沒有這個方案");
  const { data: cur } = await db.from("profiles").select("plan_id").eq("id", p.userId).single();
  const now = new Date();
  const patch: Record<string, unknown> = { plan_id: plan.id, live_bonus_minutes: p.liveBonus, mock_bonus_minutes: p.mockBonus };
  const planChanged = cur?.plan_id !== plan.id;
  // 表單預先帶入目前的到期日：只有管理者真的改了日期才採用；沒改日期而換方案時，依新方案的天數重新計算
  const expiresChanged = (p.expires ?? "") !== (p.expiresOrig ?? "");
  if (expiresChanged) patch.plan_expires_at = p.expires ? endOfTaiwanDay(p.expires) : null;
  else if (planChanged) patch.plan_expires_at = plan.duration_days ? new Date(now.getTime() + plan.duration_days * 86400_000).toISOString() : null;
  if (planChanged) Object.assign(patch, { plan_started_at: now.toISOString(), full_reports_used: 0 });
  if (p.resetUsage) Object.assign(patch, { live_seconds_used: 0, mock_seconds_used: 0, overage_seconds: 0, full_reports_used: 0 });
  const { error } = await db.from("profiles").update(patch).eq("id", p.userId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}

export async function setMonthlyCap(fd: FormData) {
  await assertAdmin();
  const cap = z.coerce.number().min(0).max(10_000_000).parse(fd.get("cap"));
  const { error } = await adminClient().from("app_settings").update({ monthly_cap_twd: cap, updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}

/** 切換語音辨識服務。之後開始的場次才套用，進行中的場次用原本那一家到結束 */
export async function setSttProvider(fd: FormData) {
  await assertAdmin();
  const id = z.enum(STT_CHOICES.map((c) => c.id) as [SttChoice, ...SttChoice[]]).parse(fd.get("provider"));
  if (!sttReady(id)) throw new Error("這個服務還沒有金鑰，不能切換");
  const { error } = await adminClient().from("app_settings").update({ stt_provider: id, updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}
