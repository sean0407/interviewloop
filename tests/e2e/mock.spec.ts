// 完成條件 8：模擬面試
import { expect, test, type Page } from "@playwright/test";
import { admin, confirm, createJobWithBank, endLive, signUp, startLive } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

const LONG = [
  "我在星河雲端科技擔任後端工程師，負責訂單系統。當時尖峰時段回應很慢，我先找出最慢的查詢，加上索引並把熱門資料放進快取，最後平均回應時間從 800ms 降到 250ms。",
  "我主要負責查詢分析與快取設計，也寫了壓力測試，確認改動上線後穩定，並把做法整理成文件分享給團隊。",
  "面對期限不夠的情況，我會先和主管確認哪些功能最重要，把範圍切小，先交付核心功能，再排後續的改善。",
];

async function openMock(page: Page, jobId: string, retry?: string) {
  await page.goto(`/app/jobs/${jobId}/mock${retry ? `?retry=${encodeURIComponent(retry)}` : ""}`);
  await expect(page.locator('[data-testid="mock-setup"][data-ready="1"]')).toBeVisible();
}

/** 一直回答到面試官結束，回傳自己說過的話 */
async function answerUntilEnd(page: Page, sid: () => string | null) {
  const said: string[] = [];
  for (let i = 0; i < 20; i++) {
    if (/\/app\/sessions\//.test(page.url())) break;
    if ((await page.getByTestId("mock-running").getAttribute("data-phase", { timeout: 1_000 }).catch(() => "finishing")) === "finishing") break;
    const last = page.getByTestId("mock-chat").locator('[data-speaker="other"]').last();
    await expect(last).toBeVisible();
    const q = (await last.textContent()) ?? "";
    const a = /有什麼想問|any questions/i.test(q) ? "沒有其他問題，謝謝您今天的時間。" : LONG[i % LONG.length];
    // 面試官最新的一句不能被貼底的輸入框蓋住
    const [b1, b2] = [await last.boundingBox(), await page.getByTestId("mock-answer").boundingBox()];
    if (b1 && b2) expect(b1.y + b1.height).toBeLessThanOrEqual(b2.y);
    const count = await page.getByTestId("mock-chat").locator('[data-speaker="other"]').count();
    await page.getByTestId("mock-answer").fill(a);
    await page.getByTestId("mock-send").click();
    said.push(a);
    await Promise.race([
      expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]')).toHaveCount(count + 1, { timeout: 20_000 }),
      page.waitForURL(/\/app\/sessions\//, { timeout: 20_000 }),
    ]).catch(() => undefined);
  }
  void sid;
  await expect(page).toHaveURL(/\/app\/sessions\//, { timeout: 20_000 });
  return said;
}

test("文字模擬面試（至少追問一次）→ 報告（五面向、逐題引用逐字稿、三個下一步）→ 重練這題 → 歷史頁分開標示", async ({ page }) => {
  await installFakeMedia(page, { other: "room", self: "room" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });

  await openMock(page, jobId);
  await page.getByLabel("面試類型").selectOption("behavioral");
  await page.getByRole("radio", { name: "10 分鐘" }).click();
  await page.getByRole("radio", { name: "文字" }).click();
  await page.getByTestId("start-mock").click();
  await expect(page.getByTestId("mock-running")).toBeVisible();
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]').first()).toBeVisible();
  const said = await answerUntilEnd(page, () => null);
  const sessionId = page.url().split("/app/sessions/")[1].split("?")[0];

  // 面試官至少追問一次
  const { data: segs } = await admin().from("transcript_segments").select("speaker,text").eq("session_id", sessionId).order("seq");
  const interviewer = segs!.filter((s) => s.speaker === "other").map((s) => s.text);
  expect(interviewer.some((t) => /你剛剛提到「|具體的例子/.test(t))).toBe(true);
  expect(interviewer.some((t) => /有什麼想問/.test(t))).toBe(true); // 給反問機會

  // 報告
  await expect(page.getByTestId("report-ready")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("session-kind")).toHaveText("模擬面試");
  for (const k of ["relevance", "structure", "specificity", "fit", "delivery"]) await expect(page.getByTestId(`dim-${k}`)).toContainText(/[1-5]/);
  const quotes = await page.getByTestId("quote").allTextContents();
  expect(quotes.length).toBeGreaterThan(0);
  for (const q of quotes) {
    const inner = q.replace(/^「/, "").replace(/」$/, "");
    expect(said.some((a) => a.includes(inner))).toBe(true); // 引文逐字出自逐字稿
  }
  await expect(page.getByTestId("next-step")).toHaveCount(3);
  await expect(page.getByTestId("report-transcript")).toContainText(said[0].slice(0, 20));

  // 重練這題 → 短場次
  const retryHref = await page.getByTestId("retrain").first().getAttribute("href");
  const retryQ = decodeURIComponent(retryHref!.split("retry=")[1]);
  expect(retryQ).not.toMatch(/我們開始吧|下一題/); // 只重練題目本身，不帶面試官的問候
  const links = await page.getByTestId("next-steps").getByRole("link").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  expect(new Set(links).size).toBe(links.length); // 同一題只放一個練習按鈕
  await page.getByTestId("retrain").first().click();
  await expect(page.locator('[data-testid="mock-setup"][data-ready="1"]')).toBeVisible();
  await expect(page.getByTestId("retry-question")).toHaveText(retryQ);
  await expect(page.getByRole("radio", { name: "5 分鐘" })).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("start-mock").click();
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]').first()).toContainText(retryQ.slice(0, 10));
  await answerUntilEnd(page, () => null);
  const retryId = page.url().split("/app/sessions/")[1].split("?")[0];
  const { data: rs } = await admin().from("sessions").select("config,state").eq("id", retryId).single();
  expect(rs!.config.singleQuestion).toBe(retryQ);
  expect(rs!.state.plan).toEqual([retryQ]);

  // 一場正式面試，讓歷史頁同時有兩種
  await startLive(page, jobId);
  await endLive(page);

  await page.goto("/app/history");
  const rows = page.getByTestId("history-row");
  await expect(rows).toHaveCount(3);
  await expect(page.locator('[data-testid="history-row"][data-kind="mock"]')).toHaveCount(2);
  await expect(page.locator('[data-testid="history-row"][data-kind="live"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="history-row"][data-kind="mock"]').first().getByTestId("history-kind")).toHaveText("模擬面試");
  await expect(page.locator('[data-testid="history-row"][data-kind="live"]').getByTestId("history-kind")).toHaveText("正式面試");
  await expect(page.locator('[data-testid="history-row"][data-kind="mock"]').first()).toContainText("重練");
  await page.getByRole("link", { name: "模擬面試", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await page.getByRole("link", { name: "正式面試", exact: true }).click();
  await expect(rows).toHaveCount(1);
});

test("語音模擬：假語音合成出題、假語音辨識回答，同時開啟協助視窗", async ({ page }) => {
  await installFakeMedia(page, { other: "room", self: "speech" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await openMock(page, jobId);
  await page.getByRole("radio", { name: "語音" }).click();
  await page.getByTestId("assist-toggle").check();
  await page.getByTestId("start-mock").click();
  await expect(page.getByTestId("mock-running")).toHaveAttribute("data-mode", "voice");

  // 面試官以（假的）語音合成提問，並自動播放
  await expect(page.getByTestId("tts-audio")).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => page.getByTestId("tts-audio").evaluate((a: HTMLAudioElement) => a.currentTime > 0 || a.ended)).toBe(true);
  // 協助視窗出現提示卡
  await expect(page.getByTestId("assist-panel").getByTestId("prompt-card")).toBeVisible();
  await expect(page.getByTestId("assist-panel").getByTestId("prompt-card")).toHaveAttribute("data-status", "complete");

  // 按「開始回答」→ 麥克風的聲音經假語音辨識變成文字 →「說完了」送出
  const before = await page.getByTestId("mock-chat").locator('[data-speaker="other"]').count();
  await page.getByTestId("talk-toggle").click();
  await expect(page.getByTestId("mock-answer")).toHaveValue(/假語音辨識/, { timeout: 20_000 });
  await page.getByTestId("talk-toggle").click();
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="self"]').last()).toContainText("假語音辨識");
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]')).toHaveCount(before + 1, { timeout: 20_000 });

  const sessionId = (await admin().from("sessions").select("id").eq("job_id", jobId).eq("kind", "mock").single()).data!.id;
  // 延遲量測：停止說話到聽到面試官第一個音（瀏覽器端量測）與伺服器端每一輪的處理時間
  await expect.poll(async () => (await admin().from("session_metrics").select("name").eq("session_id", sessionId).eq("name", "mock_voice_reply_ms")).data!.length).toBeGreaterThan(0);
  const { data: s } = await admin().from("sessions").select("usage").eq("id", sessionId).single();
  expect(s!.usage.tts.length).toBeGreaterThan(0);

  await confirm(page, "end-mock");
  await expect(page).toHaveURL(/\/app\/sessions\//, { timeout: 20_000 });
  await expect(page.getByTestId("report-ready")).toBeVisible({ timeout: 60_000 });
});
