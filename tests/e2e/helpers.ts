// 端對端測試的共用工具：以伺服器權限建立邀請碼、測試帳號、調整方案等。只用虛構資料。
import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const admin = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

export function uniqueEmail(prefix = "e2e") {
  return `${prefix}-${Date.now()}-${randomBytes(3).toString("hex")}@example.test`;
}

export async function createInvite(maxUses = 1, opts: { expiresAt?: string; disabled?: boolean } = {}) {
  const code = `T${randomBytes(4).toString("hex").toUpperCase()}`;
  const { error } = await admin().from("invite_codes").insert({ code, max_uses: maxUses, expires_at: opts.expiresAt ?? null, disabled: opts.disabled ?? false, note: "e2e" });
  if (error) throw error;
  return code;
}

export async function testLogin(page: Page, email: string, next = "/app") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByTestId("test-login").getByLabel("測試登入（只在開發環境出現）").fill(email);
  await page.getByRole("button", { name: "以測試帳號登入" }).click();
}

/** 登入並以邀請碼建立帳號，回傳使用者 id */
export async function signUp(page: Page, email = uniqueEmail()) {
  const code = await createInvite();
  await testLogin(page, email);
  await expect(page).toHaveURL(/\/invite/);
  await page.getByLabel("邀請碼").fill(code);
  await page.getByRole("button", { name: "建立帳號" }).click();
  await expect(page).toHaveURL(/\/app$/);
  const { data } = await admin().from("profiles").select("id").eq("email", email).single();
  return { email, userId: data!.id as string };
}

export function writeTemp(name: string, content: string | Buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "il-e2e-"));
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}

/** 以貼上文字的方式快速建立一個職缺並產生題庫 */
export async function createJobWithBank(page: Page, persona: { company: string; title: string; language: "zh" | "en"; resume: string; jd: string; key: string }) {
  await page.goto("/app/jobs/new");
  await page.getByLabel("公司").fill(persona.company);
  await page.getByLabel("職稱").fill(persona.title);
  await page.getByLabel("職務類別").selectOption(persona.key);
  await page.getByLabel("面試語言").selectOption(persona.language);
  const paste = page.getByRole("radio", { name: "貼上文字" });
  await paste.click();
  await page.getByLabel("履歷文字").fill(persona.resume);
  await page.getByLabel("職缺描述（JD）").fill(persona.jd);
  await page.getByRole("button", { name: "建立職缺" }).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.getByTestId("generate-bank").click();
  await expect(page.getByTestId("question").first()).toBeVisible({ timeout: 30_000 });
  return page.url().split("/").pop()!;
}

export async function finalizeQuestion(jobId: string, text: string) {
  const { error } = await admin().from("questions").update({ status: "finalized" }).eq("job_id", jobId).eq("text", text);
  if (error) throw error;
}

/** 進入正式面試：使用規範 → 設備測試（兩條聲音都選假裝置）→ 待命。回傳場次 id */
export async function startLive(page: Page, jobId: string, opts: { other?: "device" | "tab"; beforeStart?: (p: Page) => Promise<void> } = {}) {
  await page.goto(`/app/jobs/${jobId}/live`);
  await expect(page.locator('[data-testid="live-shell"][data-ready="1"]')).toBeVisible();
  const accept = page.getByRole("button", { name: "我了解並同意" });
  if (await accept.isVisible().catch(() => false)) await accept.click();
  await page.getByTestId("grant-mic").click();
  const other = page.getByLabel("對方聲音來源");
  await expect(other.locator('option[value^="device:"]').first()).toBeAttached();
  await other.selectOption(opts.other === "tab" ? "tab" : "device:fake-other");
  await page.getByLabel("你的麥克風").selectOption("device:fake-self");
  await expect(page.getByTestId("channel-other-state")).toHaveText("聽得到", { timeout: 15_000 });
  await expect(page.getByTestId("channel-self-state")).toHaveText("聽得到", { timeout: 15_000 });
  if (opts.beforeStart) await opts.beforeStart(page);
  const resp = page.waitForResponse((r) => r.url().endsWith("/api/sessions") && r.request().method() === "POST");
  await page.getByTestId("start-live").click();
  const body = await (await resp).json();
  await expect(page.getByTestId("conn-status")).toHaveAttribute("data-state", "open", { timeout: 15_000 });
  await expect(page.getByTestId("standby")).toBeVisible();
  return body.sessionId as string;
}

/** 以腳本化的逐字稿事件驅動（測試專用指令，正式環境不存在） */
export async function inject(page: Page, speaker: "other" | "self", text: string) {
  await page.evaluate(([s, t]) => (window as unknown as { __il: { send: (m: object) => void } }).__il.send({ type: "test_inject", speaker: s, text: t }), [speaker, text] as const);
}

export async function fault(page: Page, target: "stt" | "ai" | "socket", on = true) {
  await page.evaluate(([t, o]) => (window as unknown as { __il: { send: (m: object) => void } }).__il.send({ type: "test_fault", target: t, on: o }), [target, on] as const);
}

export async function questionId(jobId: string, text: string) {
  const { data } = await admin().from("questions").select("id").eq("job_id", jobId).eq("text", text).single();
  return data!.id as string;
}

/** 管理者帳號（.env.local 的 ADMIN_EMAILS 第一個，虛構信箱） */
export function adminEmail() {
  const e = (process.env.ADMIN_EMAILS ?? "").split(",")[0]?.trim();
  if (!e) throw new Error("ADMIN_EMAILS 未設定");
  return e;
}

/** 按下會刪除或結束的按鈕，再按面板裡的確認 */
export async function confirm(page: Page, testId: string) {
  await page.getByTestId(testId).click();
  await page.locator('dialog[open] [data-testid="confirm-yes"]').click();
}

/** 正式面試中，從「更多」打開一個畫面 */
export async function openView(page: Page, name: "看定稿答案" | "程式題" | "接上手機" | "看逐字稿") {
  await page.getByTestId("open-more").click();
  await page.getByTestId("more-panel").getByRole("button", { name }).click();
  await expect(page.getByTestId("more-panel")).toBeHidden();
}

/** 以按鈕結束正式面試並等到報告頁 */
export async function endLive(page: Page) {
  await page.getByTestId("open-more").click();
  await confirm(page, "end-live");
  await expect(page).toHaveURL(/\/app\/sessions\//, { timeout: 20_000 });
  return page.url().split("/app/sessions/")[1].split("?")[0];
}

/** 把本月估算花費調到上限的指定比例（插入一筆管理用的花費紀錄），回傳要清掉的紀錄 kind */
export const SPEND_KIND = "e2e-spend";
export async function setSpendRatio(ratio: number) {
  const db = admin();
  await db.from("usage_events").delete().eq("kind", SPEND_KIND);
  const { data: st } = await db.from("app_settings").select("monthly_cap_twd,usd_to_twd").eq("id", 1).single();
  const { data: cur } = await db.rpc("month_spend_usd", { p_at: new Date().toISOString() });
  const targetUsd = (ratio * Number(st!.monthly_cap_twd)) / Number(st!.usd_to_twd);
  const add = Math.max(0, targetUsd - Number(cur ?? 0));
  if (add > 0) {
    const { error } = await db.from("usage_events").insert({ user_id: null, kind: SPEND_KIND, usage: {}, est_cost_usd: add });
    if (error) throw error;
  }
}
export async function clearSpend() {
  await admin().from("usage_events").delete().eq("kind", SPEND_KIND);
}
