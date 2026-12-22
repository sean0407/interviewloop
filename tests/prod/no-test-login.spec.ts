// 完成條件 2（後半）：正式建置中不存在測試登入入口
import { expect, test } from "@playwright/test";

test("正式建置：登入頁沒有測試登入表單", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByTestId("google-login")).toBeVisible();
  await expect(page.getByTestId("test-login")).toHaveCount(0);
  await expect(page.getByText("測試登入")).toHaveCount(0);
});

test("正式建置：測試登入 API 回 404，且不會建立帳號或發出登入 cookie", async ({ request }) => {
  const r = await request.post("/api/dev/login", { form: { email: "prod-probe@example.test", next: "/app" }, maxRedirects: 0 });
  expect(r.status()).toBe(404);
  expect(r.headers()["set-cookie"] ?? "").not.toContain("sb-");
  const g = await request.get("/api/dev/login", { maxRedirects: 0 });
  expect(g.status()).toBe(404);
});
