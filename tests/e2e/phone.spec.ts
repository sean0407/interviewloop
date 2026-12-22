// 完成條件 5：手機第二螢幕
import { expect, test } from "@playwright/test";
import { admin, createJobWithBank, inject, signUp, startLive } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

test("一次性配對碼連結、不需登入、提示卡同步；配對碼用過或過期即失效", async ({ page, browser }) => {
  page.on("dialog", (d) => void d.accept());
  await installFakeMedia(page, { other: "room", self: "room" });
  const { userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const sessionId = await startLive(page, jobId);

  await page.getByRole("tab", { name: "手機第二螢幕" }).click();
  await page.getByTestId("create-pair").click();
  const code = (await page.getByTestId("pair-code").textContent())!.trim();
  expect(code).toMatch(/^\d{6}$/);

  // 手機：全新、未登入的瀏覽器環境（行動裝置尺寸）
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phone = await phoneCtx.newPage();
  const t0 = Date.now();
  await phone.goto(`/m?c=${code}`);
  await expect(phone.getByTestId("phone-standby")).toBeVisible();
  await expect(phone.getByTestId("phone-conn")).toHaveAttribute("data-state", "open");
  expect(Date.now() - t0).toBeLessThan(5000); // PRD：掃碼後 5 秒內配對
  const cookies = await phoneCtx.cookies();
  expect(cookies.filter((c) => c.name.startsWith("sb-"))).toHaveLength(0); // 沒有登入

  // 電腦出現提示卡 → 手機同步
  await inject(page, "other", "請先簡單自我介紹。");
  const desk = page.getByTestId("prompt-card").first();
  await expect(desk).toHaveAttribute("data-status", "complete");
  const firstLine = await desk.getByTestId("card-first").textContent();
  await expect(phone.getByTestId("prompt-card").getByTestId("card-first")).toHaveText(firstLine!, { timeout: 2000 });
  await inject(page, "other", "你為什麼想應徵藍鯨支付？");
  await expect(phone.getByTestId("prompt-card").getByTestId("card-question")).toContainText("為什麼想應徵藍鯨支付", { timeout: 3000 });

  // 手機重新整理：沿用已換到的權杖，仍可觀看
  await phone.reload();
  await expect(phone.getByTestId("phone-conn")).toHaveAttribute("data-state", "open");
  await expect(phone.getByTestId("prompt-card")).toBeVisible();

  // 同一組配對碼再用一次：失效
  const other = await (await browser.newContext()).newPage();
  await other.goto(`/m?c=${code}`);
  await expect(other.getByTestId("phone-error")).toContainText("已使用");

  // 過期的配對碼：失效
  const expired = "000777";
  await admin().from("pairing_codes").delete().eq("code", expired);
  await admin().from("pairing_codes").insert({ code: expired, session_id: sessionId, user_id: userId, expires_at: new Date(Date.now() - 1000).toISOString() });
  await other.goto(`/m`);
  await other.getByTestId("phone-code").fill(expired);
  await other.getByRole("button", { name: "配對" }).click();
  await expect(other.getByTestId("phone-error")).toContainText("已過期");
  await admin().from("pairing_codes").delete().eq("code", expired);

  // 結束後手機顯示已結束
  await page.getByTestId("end-live").click();
  await expect(phone.getByText("這場面試協助已結束")).toBeVisible({ timeout: 10_000 });
  await phoneCtx.close();
});
