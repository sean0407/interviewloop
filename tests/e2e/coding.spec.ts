// 完成條件 6：程式面試即時提示
import { expect, test } from "@playwright/test";
import { createJobWithBank, inject, openView, signUp, startLive, writeTemp } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

// 1×1 的 PNG（截圖路徑以假的讀題實作測試，內容不影響結果）
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("貼上題目 → 依序出現考點、解法步驟、效率、邊界、講法 → 展開程式碼並切換語言；截圖讀題；口頭追問帶入當前題目", async ({ page }) => {
  await installFakeMedia(page, { other: "room", self: "room" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await startLive(page, jobId);

  await openView(page, "程式題");
  await page.getByTestId("code-problem").fill("Valid Parentheses：給一個只含 ()[]{} 的字串，判斷括號是否正確配對。");
  await page.getByTestId("code-submit").click();
  const card = page.getByTestId("code-panel").getByTestId("prompt-card");
  await expect(card).toHaveAttribute("data-source", "code");
  await expect(card).toHaveAttribute("data-status", "complete");
  // 五個段落依序出現
  const order = await card.getByTestId("code-sections").locator("section").evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
  expect(order).toEqual(["code-testing", "code-steps", "code-complexity", "code-edge", "code-talk"]);
  for (const k of order) await expect(card.getByTestId(k!)).not.toBeEmpty();

  // 看完整程式碼，切換語言
  await card.getByRole("button", { name: "看完整程式碼" }).click();
  await expect(card.getByTestId("code-solution")).toHaveAttribute("data-lang", "python");
  await expect(card.getByTestId("code-solution").locator("pre")).toContainText("def ");
  await card.getByRole("radio", { name: "Java", exact: true }).click();
  await expect(card.getByTestId("code-solution")).toHaveAttribute("data-lang", "java");
  await expect(card.getByTestId("code-solution").locator("pre")).toContainText("class ", { timeout: 10_000 });
  await card.getByRole("radio", { name: "JavaScript" }).click();
  await expect(card.getByTestId("code-solution").locator("pre")).toContainText("function", { timeout: 10_000 });

  // 截圖路徑：使用者自己上傳截圖 → 假的讀題實作讀出題目 → 產生提示
  await page.getByLabel("上傳題目截圖").setInputFiles(writeTemp("problem.png", PNG));
  await expect(page.getByTestId("problem-read")).toContainText("Two Sum");
  await expect(card.getByTestId("card-first")).not.toBeEmpty();
  await expect(page.getByTestId("code-panel").getByTestId("prompt-card")).toHaveAttribute("data-status", "complete");

  // 換下一題：輸入框要回來，能再送一題；重新整理接回也一樣
  await page.getByRole("button", { name: "換下一題" }).click();
  await expect(page.getByTestId("code-problem")).toBeVisible();
  await expect(page.getByTestId("problem-read")).toHaveCount(0);
  await page.reload();
  await page.getByTestId("resume-live").click();
  await openView(page, "程式題");
  await expect(page.getByTestId("code-problem")).toBeVisible();
  await page.getByTestId("code-problem").fill("Two Sum：找出兩個數字的索引，使它們相加等於目標值。");
  await page.getByTestId("code-submit").click();
  await expect(card).toHaveAttribute("data-status", "complete");
  await expect(page.getByTestId("code-problem")).toBeHidden();

  // 口頭追問：帶入當前題目（Two Sum）
  await inject(page, "other", "那這個解法可以更快嗎？");
  await page.getByRole("button", { name: "回到提示" }).click();
  const follow = page.getByTestId("prompt-card").first();
  await expect(follow.getByTestId("card-question")).toContainText("可以更快嗎");
  await expect(follow.getByTestId("card-first")).toContainText("Two Sum");
  await expect(follow).toHaveAttribute("data-status", "complete");
});
