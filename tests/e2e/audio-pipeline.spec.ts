// 完成條件 3 補充：預錄音訊實際流過「擷取 → 16 kHz 降頻 → 伺服器 → 假語音辨識 → 逐字稿 → 提示卡」
import { expect, test } from "@playwright/test";
import { admin, createJobWithBank, signUp } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

test("對方用分頁聲音、自己用麥克風：兩條聲音分開辨識，只有對方的問題產生提示", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await installFakeMedia(page, { other: "room", self: "speech", tab: "speech" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await page.goto(`/app/jobs/${jobId}/live`);
  await expect(page.locator('[data-testid="live-shell"][data-ready="1"]')).toBeVisible();
  await page.getByRole("button", { name: "我了解並同意" }).click();
  await page.getByTestId("grant-mic").click();
  await page.getByLabel("對方聲音來源").selectOption("tab");
  await page.getByLabel("你的麥克風").selectOption("device:fake-self");
  await expect(page.getByTestId("channel-other-state")).toHaveText("通過：收得到聲音", { timeout: 15_000 });
  await expect(page.getByTestId("channel-self-state")).toHaveText("通過：收得到聲音", { timeout: 15_000 });
  const resp = page.waitForResponse((r) => r.url().endsWith("/api/sessions") && r.request().method() === "POST");
  await page.getByTestId("start-live").click();
  const sessionId = (await (await resp).json()).sessionId as string;

  const tr = page.getByTestId("transcript");
  // 對方：假語音辨識輸出的第一句示範題「請先簡單自我介紹。」→ 產生提示卡
  await expect(tr.locator('[data-speaker="other"]').first()).toContainText("請先簡單自我介紹", { timeout: 20_000 });
  await expect(page.getByTestId("prompt-card").first().getByTestId("card-question")).toContainText("請先簡單自我介紹");
  // 自己：麥克風那一條被辨識成「我」，不產生提示卡
  await expect(tr.locator('[data-speaker="self"]').first()).toContainText("這是我自己的回答", { timeout: 20_000 });
  const { data: cards } = await admin().from("prompt_cards").select("question").eq("session_id", sessionId);
  expect(cards!.every((c) => !c.question.includes("這是我自己的回答"))).toBe(true);

  // 對方的聲音不寫入任何儲存：recordings 桶裡沒有這場的檔案
  const { data: s } = await admin().from("sessions").select("user_id,recording_path").eq("id", sessionId).single();
  expect(s!.recording_path).toBeNull();
  const { data: files } = await admin().storage.from("recordings").list(s!.user_id);
  expect(files ?? []).toHaveLength(0);
  await page.getByTestId("end-live").click();
  await expect(page).toHaveURL(/\/app\/sessions\//, { timeout: 20_000 });
});
