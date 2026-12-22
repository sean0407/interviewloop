// 公開頁面：方案頁（未登入）、服務條款與隱私權政策（標明未經律師審閱）、Mac 版下載頁
import { expect, test } from "@playwright/test";

test("未登入可看方案頁，「我要付費」需先登入", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.getByTestId("plan-card")).toHaveCount(4);
  await expect(page.getByTestId("current-plan")).toHaveCount(0);
  await expect(page.getByTestId("waitlist-btn")).toHaveCount(0);
  await expect(page.locator('[data-testid="plan-card"][data-plan="sprint14"]').getByRole("link", { name: "登入後登記" })).toHaveAttribute("href", "/login?next=%2Fpricing");
});

test("服務條款與隱私權政策：已起草並標明未經律師審閱，涵蓋使用規範、聲音保存與第三方服務", async ({ page }) => {
  await page.goto("/terms");
  await expect(page.getByTestId("not-lawyer-reviewed")).toContainText("尚未經律師審閱");
  await expect(page.getByTestId("terms-live-rules")).toContainText("不提供任何對螢幕分享、錄影或監考軟體隱藏的功能");
  await page.goto("/privacy");
  await expect(page.getByTestId("not-lawyer-reviewed")).toContainText("尚未經律師審閱");
  await expect(page.getByTestId("privacy-audio")).toContainText("對方（面試官）的聲音");
  await expect(page.getByTestId("privacy-audio")).toContainText("30 天");
  for (const name of ["Supabase", "Anthropic", "Deepgram", "Azure"]) await expect(page.getByTestId("privacy-third-parties")).toContainText(name);
  // 頁尾連結
  await page.goto("/download");
  await page.getByRole("contentinfo").getByRole("link", { name: "隱私權政策" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
});

test("Mac 版下載頁：最低 macOS 版本、未簽章的開啟教學、權限說明", async ({ page }) => {
  await page.goto("/download");
  await expect(page.getByTestId("min-macos")).toContainText("macOS 13");
  await expect(page.getByTestId("unsigned-guide")).toBeVisible();
  await expect(page.getByTestId("unsigned-guide")).toContainText("打開");
  await expect(page.getByTestId("mac-download-pending").or(page.getByTestId("mac-download"))).toBeVisible();
});
