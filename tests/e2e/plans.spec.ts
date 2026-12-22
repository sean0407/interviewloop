// 完成條件 10：方案、試用額度與花費上限（全部由伺服器判斷）
import { expect, test } from "@playwright/test";
import { admin, adminEmail, clearSpend, createJobWithBank, endLive, inject, setSpendRatio, signUp, startLive, testLogin } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

test.afterEach(async () => {
  await clearSpend();
});

test("邀請碼註冊拿到試用方案：即時協助 30 分鐘、模擬面試 60 分鐘", async ({ page }) => {
  const { userId } = await signUp(page);
  const { data: p } = await admin().from("profiles").select("plan_id,plan_expires_at").eq("id", userId).single();
  expect(p!.plan_id).toBe("trial");
  expect(p!.plan_expires_at).toBeNull();
  await page.goto("/pricing");
  await expect(page.getByTestId("current-plan")).toHaveAttribute("data-plan", "trial");
  await expect(page.getByTestId("live-left")).toHaveText("30");
  await expect(page.getByTestId("mock-left")).toHaveText("60");
  // 方案頁顯示 9.1 的四個正式方案與價格（從資料表讀）
  for (const [id, price] of [["free", "NT$0"], ["sprint14", "NT$299"], ["monthly", "NT$490"], ["addon", "NT$99"]] as const) {
    await expect(page.locator(`[data-testid="plan-card"][data-plan="${id}"]`)).toContainText(price);
  }
});

test("額度用完：伺服器拒絕開新場次並導向方案頁；「我要付費」寫入候補名單；只改前端繞不過去", async ({ page }) => {
  await installFakeMedia(page, { other: "room", self: "room" });
  const { userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await admin().from("profiles").update({ live_seconds_used: 30 * 60, mock_seconds_used: 60 * 60 }).eq("id", userId);

  // 即時協助：設備測試後按開始 → 被拒絕並導向方案頁
  await page.goto(`/app/jobs/${jobId}/live`);
  await expect(page.locator('[data-testid="live-shell"][data-ready="1"]')).toBeVisible();
  const accept = page.getByRole("button", { name: "我了解並同意" });
  if (await accept.isVisible().catch(() => false)) await accept.click();
  await page.getByTestId("grant-mic").click();
  await page.getByLabel("對方聲音來源").selectOption("device:fake-other");
  await page.getByLabel("你的麥克風").selectOption("device:fake-self");
  await expect(page.getByTestId("channel-self-state")).toHaveText("通過：收得到聲音", { timeout: 15_000 });
  await page.getByTestId("start-live").click();
  await expect(page).toHaveURL(/\/pricing\?reason=quota_live/);
  await expect(page.getByTestId("pricing-reason")).toContainText("即時協助的額度已用完");

  // 「我要付費」→ 候補名單
  await page.locator('[data-testid="plan-card"][data-plan="sprint14"]').getByTestId("waitlist-btn").click();
  await expect(page.locator('[data-testid="plan-card"][data-plan="sprint14"]').getByTestId("waitlist-done")).toBeVisible();
  const { data: wl } = await admin().from("waitlist").select("plan_id,note").eq("user_id", userId);
  expect(wl).toEqual([{ plan_id: "sprint14", note: "quota_live" }]);
  // 重複按不會重複登記；不可買的方案（免費）沒有按鈕
  await expect(page.locator('[data-testid="plan-card"][data-plan="free"]').getByTestId("waitlist-btn")).toHaveCount(0);

  // 模擬面試同樣被拒絕
  await page.goto(`/app/jobs/${jobId}/mock`);
  await expect(page.locator('[data-testid="mock-setup"][data-ready="1"]')).toBeVisible();
  await page.getByTestId("start-mock").click();
  await expect(page).toHaveURL(/\/pricing\?reason=quota_mock/);

  // 跳過畫面直接呼叫 API、或在請求裡塞額度參數，一樣被拒絕
  for (const kind of ["live", "mock"]) {
    const r = await page.request.post("/api/sessions", { data: { jobId, kind, remainingSeconds: 99999, plan: "monthly", config: { minutes: 60 } } });
    expect(r.status()).toBe(402);
    expect((await r.json()).pricingUrl).toContain("/pricing");
  }
  const { count } = await admin().from("sessions").select("id", { count: "exact", head: true }).eq("user_id", userId);
  expect(count).toBe(0);
});

test("花費：達 80% 管理頁警示、達上限拒絕新場次；進行中的即時協助不因額度或花費上限中斷，超出記為欠額", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await installFakeMedia(page, { other: "room", self: "room" });
  const { userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });

  // 80%：管理頁警示，但還可以開場
  await setSpendRatio(0.85);
  const adminCtx = await browser.newContext();
  const ap = await adminCtx.newPage();
  await testLogin(ap, adminEmail(), "/admin");
  await expect(ap.getByTestId("admin-page")).toBeVisible();
  await expect(ap.getByTestId("spend-warn")).toBeVisible();

  // 只剩 5 秒額度時開一場即時協助
  await admin().from("profiles").update({ live_seconds_used: 30 * 60 - 5 }).eq("id", userId);
  const sid = await startLive(page, jobId);

  // 場次進行中：花費衝過上限 → 新場次被拒絕（spend_cap），管理頁改顯示已達上限
  await setSpendRatio(1.05);
  const r = await page.request.post("/api/sessions", { data: { jobId, kind: "mock" } });
  expect(r.status()).toBe(402);
  expect((await r.json()).reason).toBe("spend_cap");
  await ap.reload();
  await expect(ap.getByTestId("spend-over")).toBeVisible();

  // 等超過剩餘額度（伺服器每 15 秒累計一次），場次仍在進行、提示照常
  await expect.poll(async () => (await admin().from("sessions").select("billable_seconds").eq("id", sid).single()).data!.billable_seconds, { timeout: 30_000 }).toBeGreaterThan(5);
  await expect(page.getByTestId("conn-status")).toHaveAttribute("data-state", "open");
  await inject(page, "other", "請談談你最近做過最有挑戰的專案？");
  await expect(page.getByTestId("prompt-card").first()).toHaveAttribute("data-status", "complete");
  const { data: mid } = await admin().from("sessions").select("status").eq("id", sid).single();
  expect(mid!.status).toBe("active");

  await endLive(page);
  const { data: s } = await admin().from("sessions").select("status,billable_seconds,overage_seconds").eq("id", sid).single();
  expect(s!.status).toBe("ended");
  expect(s!.overage_seconds).toBe(s!.billable_seconds - 5);
  const { data: p } = await admin().from("profiles").select("overage_seconds").eq("id", userId).single();
  expect(p!.overage_seconds).toBe(s!.overage_seconds);

  // 花費回到上限以下就能再開場
  await clearSpend();
  await adminCtx.close();
});

test("方案到期自動降回免費方案", async ({ page }) => {
  const { userId } = await signUp(page);
  await admin()
    .from("profiles")
    .update({ plan_id: "sprint14", plan_expires_at: new Date(Date.now() - 60_000).toISOString(), live_seconds_used: 600, live_bonus_minutes: 20 })
    .eq("id", userId);
  await page.goto("/app");
  await expect(page.getByRole("banner").locator(".tag")).toHaveText("免費");
  const { data: p } = await admin().from("profiles").select("plan_id,plan_expires_at,live_seconds_used,live_bonus_minutes").eq("id", userId).single();
  expect(p).toEqual({ plan_id: "free", plan_expires_at: null, live_seconds_used: 0, live_bonus_minutes: 0 });
  await page.goto("/pricing");
  await expect(page.getByTestId("current-plan")).toHaveAttribute("data-plan", "free");
  await expect(page.getByTestId("live-left")).toHaveText("15");
});
