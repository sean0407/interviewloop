// 完成條件 2：準備流程
import { expect, test } from "@playwright/test";
import { admin, createInvite, testLogin, uniqueEmail, writeTemp } from "./helpers";
import { TECH } from "../fixtures/personas";

test("準備流程：測試登入 → 邀請碼建立帳號 → 建立職缺 → 上傳履歷與貼 JD → 解析與契合度 → 題目與答案 → 編輯並定稿", async ({ page }) => {
  const email = uniqueEmail("prep");
  const code = await createInvite();
  await testLogin(page, email);
  await expect(page).toHaveURL(/\/invite/);
  await page.getByLabel("邀請碼").fill(code.toLowerCase()); // 大小寫不影響
  await page.getByRole("button", { name: "建立帳號" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByTestId("quota-card")).toContainText("試用方案");
  await expect(page.getByTestId("live-remaining")).toHaveText("30 分鐘");
  await expect(page.getByTestId("mock-remaining")).toHaveText("60 分鐘");

  await page.getByRole("link", { name: "新增職缺" }).first().click();
  await page.getByLabel("公司").fill(TECH.company);
  await page.getByLabel("職稱").fill(TECH.title);
  await page.getByLabel("職務類別").selectOption("tech");
  await page.getByLabel("面試日期（選填）").fill("2026-12-20");
  await page.getByLabel("履歷檔案").setInputFiles(writeTemp("resume.txt", TECH.resume));
  await page.getByLabel("職缺描述（JD）").fill(TECH.jd);
  const t0 = Date.now();
  await page.getByRole("button", { name: "建立職缺" }).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  expect(Date.now() - t0).toBeLessThan(30_000); // PRD 6.2：30 秒內看到結構化結果

  await expect(page.getByTestId("resume-parsed")).toContainText("星河雲端科技｜後端工程師");
  await expect(page.getByTestId("jd-parsed")).toContainText("熟悉 PostgreSQL");
  await expect(page.getByTestId("fit-summary")).toContainText("履歷對得上");
  await expect(page.getByTestId("fit-summary")).toContainText("最可能被追問");

  await page.getByTestId("generate-bank").click();
  const questions = page.getByTestId("question");
  await expect(questions.first()).toBeVisible({ timeout: 30_000 });
  const n = await questions.count();
  expect(n).toBeGreaterThanOrEqual(15);
  expect(n).toBeLessThanOrEqual(25);

  // 改一題答案（自動儲存）並定稿
  const ANSWER = "我是林小安，在星河雲端科技擔任後端工程師，把訂單系統的平均回應時間從 800ms 降到 250ms。";
  await questions.first().click();
  await page.getByLabel("你的答案").fill(ANSWER);
  await expect(page.getByTestId("cue-preview")).toContainText("我是林小安"); // 面試時的樣子跟著變
  await expect(page.getByTestId("save-state")).toHaveText("已儲存");
  await page.getByRole("button", { name: "定稿", exact: true }).click();
  await expect(page.locator('[data-testid="question"][data-status="finalized"]')).toHaveCount(1);
  await expect(page.getByText("已定稿 1 題")).toBeVisible();
  // 重新整理後答案還在
  await page.reload();
  await page.getByTestId("question").first().click();
  await expect(page.getByLabel("你的答案")).toHaveValue(ANSWER);
});

test("沒有有效邀請碼無法建立帳號", async ({ page }) => {
  const email = uniqueEmail("noinvite");
  await testLogin(page, email);
  await expect(page).toHaveURL(/\/invite/);
  // 不存在的碼、停用的碼、過期的碼、用完的碼；每次重新載入頁面，確認錯誤訊息是這一次送出產生的
  const disabled = await createInvite(1, { disabled: true });
  const expired = await createInvite(1, { expiresAt: "2020-01-01T00:00:00Z" });
  const used = await createInvite(1);
  await admin().from("invite_codes").update({ uses: 1 }).eq("code", used);
  for (const [c, why] of [["NOPE-0000", "有沒有打錯"], [disabled, "已經停用"], [expired, "已經過期"], [used, "已經用完"]]) {
    await page.goto("/invite");
    await expect(page.locator("p[role=alert]")).toHaveCount(0);
    await page.getByLabel("邀請碼").fill(c);
    await page.getByRole("button", { name: "建立帳號" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("邀請碼無效");
    await expect(page.locator("p[role=alert]")).toContainText(why);
    await expect(page.getByLabel("邀請碼")).toHaveValue(c); // 輸錯不用整組重打
  }
  const { data } = await admin().from("profiles").select("id").eq("email", email);
  expect(data).toHaveLength(0);
  // 未建立帳號不能進入 /app
  await page.goto("/app");
  await expect(page).toHaveURL(/\/invite/);
  // 用錯 Google 帳號登入時，可以登出再換一個
  await page.getByRole("button", { name: "換一個帳號" }).click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login/);
});

test("未登入無法存取任何頁面", async ({ page }) => {
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login\?next=%2Fapp/);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/invite");
  await expect(page).toHaveURL(/\/login/);
});

test("Google 登入按鈕已接好：按下後導向 Supabase 的 Google 授權流程", async ({ page }) => {
  await page.goto("/login");
  const btn = page.getByTestId("google-login");
  await expect(btn).toBeVisible();
  // 本機沒有 Google 金鑰：Supabase 會回「provider 未啟用」，畫面要明確說明設定方式
  const [req] = await Promise.all([page.waitForRequest((r) => r.url().includes("/auth/v1/authorize") && r.url().includes("provider=google"), { timeout: 10_000 }).catch(() => null), btn.click()]);
  if (req) {
    expect(req.url()).toContain("redirect_to=");
    expect(decodeURIComponent(req.url())).toContain("/auth/callback");
  } else {
    await expect(page.getByRole("alert")).toContainText("Google 登入還沒設定好");
  }
});
