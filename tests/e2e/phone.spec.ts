// 完成條件 5：手機第二螢幕
import { expect, test } from "@playwright/test";
import { admin, createJobWithBank, endLive, fault, inject, openView, signUp, startLive } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

test("一次性配對碼連結、不需登入、提示卡同步；配對碼用過或過期即失效", async ({ page, browser }) => {
  await installFakeMedia(page, { other: "room", self: "room" });
  const { userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const sessionId = await startLive(page, jobId);

  await openView(page, "接上手機");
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
  await page.getByRole("button", { name: "回到提示" }).click();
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

  // 手機只看提示：沒有完整答案；AI 停了也不列出定稿答案全文
  await expect(page.getByRole("button", { name: "看完整答案" })).toBeVisible();
  await expect(phone.getByRole("button", { name: "看完整答案" })).toHaveCount(0);
  await fault(page, "ai");
  await inject(page, "other", "請說明一次你和同事意見不同的經驗，最後怎麼解決？");
  await expect(phone.getByTestId("card-first")).toContainText("請看電腦上的定稿答案");
  await expect(phone.getByTestId("finalized-list")).toHaveCount(0);
  await expect(phone.getByText("還沒有定稿的答案")).toHaveCount(0);
  await openView(page, "程式題");
  await page.getByTestId("code-problem").fill("機密題目：反轉一個單向鏈結串列。");
  await page.getByTestId("code-submit").click();
  await expect(phone.getByTestId("card-question")).toHaveText("程式題");
  await expect(phone.getByText("機密題目")).toHaveCount(0);
  await fault(page, "ai", false);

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
  await endLive(page);
  await expect(phone.getByText("這場面試結束了")).toBeVisible({ timeout: 10_000 });
  await phoneCtx.close();
});
