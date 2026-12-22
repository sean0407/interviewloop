// 完成條件 13（以及 9 的「非管理者進不了管理頁」）：紀錄與管理頁
import { expect, test } from "@playwright/test";
import { admin, adminEmail, createInvite, createJobWithBank, endLive, inject, signUp, startLive, testLogin, uniqueEmail } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

test("非管理者進不了管理頁；未登入會被導向登入", async ({ page, browser }) => {
  const anon = await browser.newContext();
  const ap = await anon.newPage();
  await ap.goto("/admin");
  await expect(ap).toHaveURL(/\/login\?next=%2Fadmin/);
  await anon.close();

  await signUp(page);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/app\?denied=admin/);
  await expect(page.getByText("只有管理者可以進入管理頁。")).toBeVisible();
  await expect(page.getByRole("link", { name: "管理" })).toHaveCount(0);
});

test("每場即時協助與模擬都寫入延遲、用量、估算成本；管理頁：邀請碼、使用者方案與額度、花費上限、場次紀錄、候補名單", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await installFakeMedia(page, { other: "speech", self: "room" });
  page.on("dialog", (d) => void d.accept().catch(() => undefined));
  const { email, userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });

  // 一場即時協助
  const liveId = await startLive(page, jobId);
  await inject(page, "other", "請談談你最近做過最有挑戰的專案？");
  await expect(page.getByTestId("prompt-card").first()).toHaveAttribute("data-status", "complete");
  await endLive(page);
  // 一場文字模擬
  await page.goto(`/app/jobs/${jobId}/mock`);
  await expect(page.locator('[data-testid="mock-setup"][data-ready="1"]')).toBeVisible();
  await page.getByTestId("start-mock").click();
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]').first()).toBeVisible();
  await page.getByTestId("mock-answer").fill("我在星河雲端科技負責訂單系統，把平均回應時間從 800ms 降到 250ms。");
  await page.getByTestId("mock-send").click();
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]')).toHaveCount(2);
  await page.getByTestId("end-mock").click();
  await expect(page).toHaveURL(/\/app\/sessions\//, { timeout: 20_000 });
  const mockId = page.url().split("/app/sessions/")[1].split("?")[0];

  // 資料庫：兩場都有延遲、用量、估算成本
  const db = admin();
  for (const [sid, metric] of [[liveId, "card_first_ms"], [mockId, "mock_turn_ms"]] as const) {
    const { data: ms } = await db.from("session_metrics").select("name,value").eq("session_id", sid).eq("name", metric);
    expect(ms!.length).toBeGreaterThan(0);
    const { data: s } = await db.from("sessions").select("usage,est_cost_usd,billable_seconds").eq("id", sid).single();
    expect(s!.usage.llm.length).toBeGreaterThan(0);
    expect(s!.usage.llm[0].inputTokens).toBeGreaterThan(0);
    expect(s!.est_cost_usd).not.toBeNull();
  }
  const { data: live } = await db.from("sessions").select("usage").eq("id", liveId).single();
  expect(live!.usage.stt.length).toBeGreaterThan(0); // 語音辨識秒數也有記

  // 候補名單
  await page.goto("/pricing");
  await page.locator('[data-testid="plan-card"][data-plan="monthly"]').getByTestId("waitlist-btn").click();
  await expect(page.locator('[data-testid="plan-card"][data-plan="monthly"]').getByTestId("waitlist-done")).toBeVisible();

  // ---- 管理者 ----
  const ctx = await browser.newContext();
  const ap = await ctx.newPage();
  await testLogin(ap, adminEmail(), "/admin");
  await expect(ap.getByTestId("admin-page")).toBeVisible();

  // 延遲對照 PRD 目標
  await expect(ap.locator('[data-testid="latency-row"][data-key="live_generated"]')).toContainText("6.8");
  await expect(ap.locator('[data-testid="latency-row"][data-key="mock_voice"]')).toContainText("6.4");
  expect(Number(await ap.locator('[data-testid="latency-row"][data-key="live_generated"]').getAttribute("data-n"))).toBeGreaterThan(0);

  // 邀請碼：產生 → 停用（停用後不能註冊）→ 重新啟用
  const code = `ADM${Date.now().toString(36).toUpperCase()}`;
  await ap.getByTestId("invite-code-input").fill(code.toLowerCase());
  await ap.getByTestId("invite-max-uses").fill("2");
  await ap.getByTestId("invite-note").fill("管理頁測試");
  await ap.getByTestId("invite-create").click();
  const row = ap.locator(`[data-testid="invite-row"][data-code="${code}"]`);
  await expect(row).toHaveAttribute("data-status", "可使用");
  await expect(row.getByTestId("invite-uses")).toHaveText("0／2");
  await row.getByTestId("invite-toggle").click();
  await expect(row).toHaveAttribute("data-status", "已停用");
  const ctx2 = await browser.newContext();
  const np = await ctx2.newPage();
  await testLogin(np, uniqueEmail("adm"));
  await np.getByLabel("邀請碼").fill(code);
  await np.getByRole("button", { name: "建立帳號" }).click();
  await expect(np.locator("p[role=alert]")).toBeVisible();
  await row.getByTestId("invite-toggle").click();
  await expect(row).toHaveAttribute("data-status", "可使用");
  await np.getByLabel("邀請碼").fill(code);
  await np.getByRole("button", { name: "建立帳號" }).click();
  await expect(np).toHaveURL(/\/app$/);
  await ap.reload();
  await expect(ap.locator(`[data-testid="invite-row"][data-code="${code}"]`).getByTestId("invite-uses")).toHaveText("1／2");
  await ctx2.close();
  // 自動產生的邀請碼
  const before = await ap.getByTestId("invite-row").count();
  await ap.getByTestId("invite-create").click();
  await expect(ap.getByTestId("invite-row")).toHaveCount(Math.min(before + 1, 100));
  await expect(ap.getByTestId("invite-row").first()).toHaveAttribute("data-code", /^IL-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  // 使用者：搜尋 → 改方案、加額度
  await ap.getByTestId("user-search").fill(email);
  await ap.getByTestId("user-search").press("Enter");
  await expect(ap).toHaveURL(/q=/);
  const urow = ap.locator(`[data-testid="user-row"][data-email="${email}"]`);
  await expect(urow).toHaveAttribute("data-plan", "trial");
  await urow.getByTestId("user-plan").selectOption("monthly");
  await urow.getByTestId("user-live-bonus").fill("30");
  await urow.getByTestId("user-mock-bonus").fill("15");
  await urow.getByTestId("user-save").click();
  await expect(urow).toHaveAttribute("data-plan", "monthly");
  const { data: p } = await db.from("profiles").select("plan_id,plan_expires_at,live_bonus_minutes,mock_bonus_minutes").eq("id", userId).single();
  expect(p!.plan_id).toBe("monthly");
  expect(p!.live_bonus_minutes).toBe(30);
  expect(p!.mock_bonus_minutes).toBe(15);
  const days = (new Date(p!.plan_expires_at).getTime() - Date.now()) / 86400_000;
  expect(days).toBeGreaterThan(29.9);
  expect(days).toBeLessThan(30.1);
  // 月訂 8 小時＋加 30 分鐘，扣掉剛剛用掉的
  await expect(urow.getByTestId("user-remaining")).toContainText(/即時剩 5\d\d 分/);
  // 手動指定到期日
  await urow.getByTestId("user-expires").fill("2027-01-31");
  await urow.getByTestId("user-save").click();
  await expect.poll(async () => (await db.from("profiles").select("plan_expires_at").eq("id", userId).single()).data!.plan_expires_at).toMatch(/^2027-01-31T15:59:59/);
  await ap.reload();
  await expect(urow.getByTestId("user-expires")).toHaveValue("2027-01-31");

  // 場次紀錄（搜尋後只列這位使用者）
  const liveRow = ap.locator(`[data-testid="session-log-row"][data-session="${liveId}"]`);
  await expect(liveRow).toBeVisible();
  expect(Number(await liveRow.getAttribute("data-metrics"))).toBeGreaterThan(0);
  await expect(liveRow.getByTestId("session-latency")).toContainText("s／");
  await expect(liveRow.getByTestId("session-usage")).toContainText("tokens");
  await expect(liveRow.getByTestId("session-cost")).toContainText("US$");
  await expect(ap.locator(`[data-testid="session-log-row"][data-session="${mockId}"]`)).toHaveAttribute("data-kind", "mock");
  // 錯誤欄：寫入一筆錯誤紀錄後會顯示
  await db.from("error_events").insert({ session_id: liveId, user_id: userId, source: "stt", message: "e2e 測試錯誤" });
  await ap.reload();
  await expect(liveRow.getByTestId("session-errors")).toContainText("e2e 測試錯誤");

  // 候補名單
  await expect(ap.locator(`[data-testid="waitlist-row"][data-email="${email}"][data-plan="monthly"]`)).toBeVisible();

  // 語音辨識：切換後寫進設定、畫面標示使用中；測試模式會說明還沒生效
  const { data: before2 } = await db.from("app_settings").select("stt_provider").eq("id", 1).single();
  try {
    await db.from("app_settings").update({ stt_provider: "deepgram" }).eq("id", 1);
    await ap.reload();
    await expect(ap.getByTestId("stt-fake")).toBeVisible();
    const openai = ap.locator('[data-testid="stt-choice"][data-provider="openai"]');
    const sent = ap.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
    await openai.getByTestId("stt-switch").click();
    const action = await sent;
    await expect(openai.getByTestId("stt-current")).toBeVisible();
    await expect(ap.getByTestId("admin-stt")).toHaveAttribute("data-selected", "openai");
    expect((await db.from("app_settings").select("stt_provider").eq("id", 1).single()).data!.stt_provider).toBe("openai");
    // 同一個請求：一般會員直接重送無效，管理者重送有效
    const provider = async () => (await db.from("app_settings").select("stt_provider").eq("id", 1).single()).data!.stt_provider;
    const h = action.headers();
    const replay = (p: typeof page) => p.request.post("/admin", { headers: { "next-action": h["next-action"], "content-type": h["content-type"], origin: new URL(ap.url()).origin }, data: action.postDataBuffer()! });
    await db.from("app_settings").update({ stt_provider: "deepgram" }).eq("id", 1);
    await replay(page);
    expect(await provider()).toBe("deepgram");
    await replay(ap);
    expect(await provider()).toBe("openai");
  } finally {
    await db.from("app_settings").update({ stt_provider: before2!.stt_provider }).eq("id", 1);
  }

  // 花費上限設定
  const { data: st } = await db.from("app_settings").select("monthly_cap_twd").eq("id", 1).single();
  const original = Number(st!.monthly_cap_twd);
  try {
    await ap.getByTestId("cap-input").fill("2345");
    await ap.getByTestId("cap-save").click();
    await expect(ap.getByTestId("spend-cap")).toHaveText("NT$2,345");
    expect(Number((await db.from("app_settings").select("monthly_cap_twd").eq("id", 1).single()).data!.monthly_cap_twd)).toBe(2345);
  } finally {
    await db.from("app_settings").update({ monthly_cap_twd: original }).eq("id", 1);
  }
  await ctx.close();
  void createInvite;
});
