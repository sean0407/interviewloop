// 完成條件 3、4：網頁版即時協助（以預錄音訊與腳本化的逐字稿事件驅動）與降級
import { expect, test, type Page } from "@playwright/test";
import { admin, createJobWithBank, fault, finalizeQuestion, inject, signUp, startLive } from "./helpers";
import { accessToken, hostSocket } from "./ws";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

test.beforeEach(async ({ page }) => {
  await installFakeMedia(page, { other: "room", self: "room" });
});

const INTRO = "請先簡單自我介紹。";

async function setup(page: Page) {
  const { userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await finalizeQuestion(jobId, INTRO);
  return { userId, jobId };
}

const lastCard = (page: Page) => page.getByTestId("prompt-card").first();

test("即時協助：設備測試 → 待命 → 定稿命中 → 當場生成 → 追問帶上下文 → 自己講話不觸發 → 快捷鍵 → 顯示方式 → 報告 → 加入題庫", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  const { userId, jobId } = await setup(page);

  // 首次使用顯示使用規範
  await page.goto(`/app/jobs/${jobId}/live`);
  await expect(page.getByTestId("live-rules")).toContainText("不得使用");
  const sessionId = await startLive(page, jobId);

  // 1. 題庫中已定稿的題目：顯示定稿答案並標示來源
  await inject(page, "other", INTRO);
  await expect(lastCard(page)).toHaveAttribute("data-source", "finalized");
  await expect(lastCard(page).getByTestId("card-source")).toHaveText("你的定稿答案");
  await expect(lastCard(page).getByTestId("card-question")).toContainText(INTRO);
  await expect(lastCard(page)).toHaveAttribute("data-status", "complete");

  // 2. 題庫沒有的題目：當場生成並標示來源
  const NEW_Q = "如果要你設計一個每秒十萬筆寫入的排行榜系統，你會怎麼做？";
  await inject(page, "other", NEW_Q);
  await expect(lastCard(page).getByTestId("card-question")).toContainText("排行榜系統");
  await expect(lastCard(page)).toHaveAttribute("data-status", "complete");
  const src = await lastCard(page).getAttribute("data-source");
  expect(["generated", "knowledge"]).toContain(src);
  await expect(lastCard(page).getByTestId("card-source")).toHaveText(src === "generated" ? "依履歷生成" : "一般知識");

  // 3. 追問：提示帶上前一題的上下文
  await inject(page, "other", "那你剛剛說的這個做法，具體會遇到什麼瓶頸？");
  await expect(lastCard(page).getByTestId("card-question")).toContainText("瓶頸");
  await expect(lastCard(page).getByTestId("card-first")).toContainText("接續上一題「如果要你設計一個每秒十萬筆");

  // 4. 使用者自己講話（即使是問句）不觸發提示
  const before = await page.getByTestId("card-history").locator("li").count();
  await inject(page, "self", "請問你們團隊現在有幾個人？");
  await expect(page.getByTestId("transcript").locator('[data-speaker="self"]').last()).toContainText("團隊現在有幾個人");
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("card-history").locator("li")).toHaveCount(before);

  // 5. 手動模式＋快捷鍵觸發
  await page.getByTestId("auto-toggle").click();
  await expect(page.getByTestId("auto-toggle")).toHaveText("手動提示");
  await inject(page, "other", "你在星河雲端科技最常用哪一種資料庫？");
  await page.waitForTimeout(1200);
  await expect(page.getByTestId("card-history").locator("li")).toHaveCount(before); // 手動模式不自動出卡
  await page.keyboard.press("Alt+KeyQ");
  await expect(lastCard(page).getByTestId("card-question")).toContainText("哪一種資料庫");
  await expect(lastCard(page)).toContainText("手動觸發");
  await page.getByTestId("auto-toggle").click();
  await expect(page.getByTestId("auto-toggle")).toHaveText("自動提示");

  // 6. 設定切換「完整答案」與「重點」都生效（並寫入個人設定）
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-panel").getByRole("radio", { name: "完整答案" }).click();
  await expect(lastCard(page)).toHaveAttribute("data-mode", "full");
  await expect(lastCard(page).getByTestId("card-full")).toBeVisible();
  await expect(lastCard(page).getByRole("button", { name: "展開完整示範回答" })).toHaveCount(0);
  await expect.poll(async () => (await admin().from("profiles").select("settings").eq("id", userId).single()).data!.settings.display_mode).toBe("full");
  await page.getByTestId("settings-panel").getByRole("radio", { name: "重點" }).click();
  await expect(lastCard(page)).toHaveAttribute("data-mode", "points");
  await expect(lastCard(page).getByTestId("card-full")).toHaveCount(0);
  await expect(lastCard(page).getByTestId("card-points")).toBeVisible();
  await lastCard(page).getByRole("button", { name: "展開完整示範回答" }).click();
  await expect(lastCard(page).getByTestId("card-full")).toBeVisible();
  await expect.poll(async () => (await admin().from("profiles").select("settings").eq("id", userId).single()).data!.settings.display_mode).toBe("points");
  await page.getByTestId("open-settings").click();

  // 自己的回答（給報告用）
  await inject(page, "self", "我在星河雲端科技負責訂單系統，把平均回應時間從 800ms 降到 250ms。");

  // 7. 結束 → 正式面試檢討報告 → 把被問到的題目加入題庫
  await page.getByTestId("end-live").click();
  await expect(page).toHaveURL(new RegExp(`/app/sessions/${sessionId}`), { timeout: 20_000 });
  await expect(page.getByTestId("report-ready")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("session-kind")).toHaveText("正式面試");
  const asked = page.getByTestId("asked").filter({ hasText: "排行榜系統" });
  await expect(asked.getByTestId("add-to-bank")).toBeVisible();
  await expect(page.getByTestId("asked").filter({ hasText: INTRO }).getByTestId("in-bank")).toBeVisible();
  await asked.getByTestId("add-to-bank").click();
  await expect(asked.getByTestId("in-bank")).toBeVisible();
  const { data: q } = await admin().from("questions").select("origin").eq("job_id", jobId).eq("text", NEW_Q).single();
  expect(q!.origin).toBe("live_asked");

  // 每張提示卡都有延遲紀錄；場次寫入用量與估算成本
  const { data: m } = await admin().from("session_metrics").select("name,value").eq("session_id", sessionId).eq("name", "card_first_ms");
  expect(m!.length).toBeGreaterThanOrEqual(4);
  const { data: s } = await admin().from("sessions").select("status,usage,est_cost_usd,report_status").eq("id", sessionId).single();
  expect(s!.status).toBe("ended");
  expect(s!.report_status).toBe("ready");
  expect(s!.usage).toBeTruthy();
});

test("降級：語音辨識失效可打字、模型失效可瀏覽定稿答案、斷線自動重連且逐字稿接續", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  const { jobId } = await setup(page);
  await startLive(page, jobId);

  // 語音辨識失效：畫面明確顯示，打字輸入問題仍有提示
  await fault(page, "stt", true);
  await expect(page.getByTestId("stt-status")).toHaveAttribute("data-ok", "no");
  await expect(page.getByTestId("banner-stt")).toContainText("語音辨識暫時中斷");
  await page.getByTestId("typed-question").fill("你為什麼想離開目前的工作？");
  await page.getByTestId("typed-question").press("Enter");
  await expect(lastCard(page).getByTestId("card-question")).toContainText("為什麼想離開");
  await expect(lastCard(page)).toContainText("打字輸入");
  await expect(lastCard(page)).toHaveAttribute("data-status", "complete");
  await fault(page, "stt", false);
  await expect(page.getByTestId("stt-status")).toHaveAttribute("data-ok", "yes");

  // 模型服務失效：顯示定稿答案清單，也可打開「定稿答案」分頁瀏覽
  await fault(page, "ai", true);
  await expect(page.getByTestId("ai-status")).toHaveAttribute("data-ok", "no");
  await inject(page, "other", "說說你最近讀的一本技術書？");
  await expect(lastCard(page)).toHaveAttribute("data-source", "unavailable");
  await expect(lastCard(page).getByTestId("finalized-list")).toContainText(INTRO);
  await page.getByTestId("open-finalized").click();
  await expect(page.getByTestId("finalized-tab").getByTestId("finalized-list")).toContainText(INTRO);
  // 模型失效時，命中定稿題目仍直接顯示定稿答案
  await inject(page, "other", INTRO);
  await expect(lastCard(page)).toHaveAttribute("data-source", "finalized");
  await fault(page, "ai", false);
  await expect(page.getByTestId("ai-status")).toHaveAttribute("data-ok", "yes");

  // 斷線：自動重連，逐字稿接續（不重複、不遺漏）
  await inject(page, "other", "斷線前的第一句話。");
  await expect(page.getByTestId("transcript")).toContainText("斷線前的第一句話");
  const n = await page.getByTestId("transcript").locator("[data-seq]").count();
  await fault(page, "socket");
  await expect(page.getByTestId("conn-status")).toHaveAttribute("data-state", "reconnecting", { timeout: 5000 });
  await expect(page.getByTestId("banner-reconnect")).toBeVisible();
  await expect(page.getByTestId("conn-status")).toHaveAttribute("data-state", "open", { timeout: 10_000 });
  await inject(page, "other", "重連後的第二句話。");
  await expect(page.getByTestId("transcript")).toContainText("重連後的第二句話");
  const seqs = await page.getByTestId("transcript").locator("[data-seq]").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-seq"))));
  expect(seqs.length).toBe(n + 1);
  expect(new Set(seqs).size).toBe(seqs.length);
  expect(seqs).toEqual([...seqs].sort((a, b) => a - b));

  await page.getByTestId("end-live").click();
  await expect(page).toHaveURL(/\/app\/sessions\//, { timeout: 20_000 });
});

test("逐句串流：完整卡產生完之前就能看到第一行；舊題目更新時不搶走新題目的畫面；手機同步", async ({ page, browser }) => {
  page.on("dialog", (d) => void d.accept());
  const { jobId } = await setup(page);
  await startLive(page, jobId);
  await page.getByRole("tab", { name: "手機第二螢幕" }).click();
  await page.getByTestId("create-pair").click();
  const code = (await page.getByTestId("pair-code").textContent())!.trim();
  const phone = await (await browser.newContext({ viewport: { width: 375, height: 667 } })).newPage();
  await phone.goto(`/m?c=${code}`);
  await expect(phone.getByTestId("phone-standby")).toBeVisible();

  // 記錄電腦與手機畫面上出現過的題目與狀態
  for (const p of [page, phone])
    await p.evaluate(() => {
      const w = window as unknown as { __seen: string[] };
      w.__seen = [];
      new MutationObserver(() => {
        const c = document.querySelector<HTMLElement>('[data-testid="prompt-card"]');
        if (!c) return;
        const row = [c.querySelector('[data-testid="card-question"]')?.textContent?.includes("第二題") ? "B" : "A", c.dataset.status, c.querySelector('[data-testid="card-first"]')?.textContent?.replace("…", "").trim() ? "text" : "empty"].join(":");
        if (w.__seen[w.__seen.length - 1] !== row) w.__seen.push(row);
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    });
  await inject(page, "other", "第一題，你做過最有挑戰的專案是什麼？");
  await expect(page.getByTestId("card-streaming")).toBeVisible();
  await inject(page, "other", "第二題，你為什麼想離開現在的工作？");
  for (const p of [page, phone]) {
    await expect(p.getByTestId("card-question")).toContainText("第二題");
    await expect(p.getByTestId("prompt-card").first()).toHaveAttribute("data-status", "complete");
    await p.waitForTimeout(500);
    const seen = await p.evaluate(() => (window as unknown as { __seen: string[] }).__seen);
    expect(seen).toContain("A:partial:text");
    expect(seen).toContain("B:partial:text");
    expect(seen.slice(seen.findIndex((x) => x.startsWith("B"))).every((x) => x.startsWith("B"))).toBe(true);
  }
});

test("說到一半按結束：最後一句仍寫進逐字稿，但不再觸發提示；場次會記下用哪一家語音辨識", async ({ page }) => {
  const { userId, jobId } = await setup(page);
  await admin().from("profiles").update({ live_rules_accepted_at: new Date().toISOString() }).eq("id", userId);
  const { data: u } = await admin().auth.admin.getUserById(userId);
  const token = await accessToken(u.user!.email!);
  const { sessionId } = await (await page.request.post("/api/sessions", { data: { jobId, kind: "live" } })).json();
  const s = await hostSocket(token, sessionId);
  // 對方說話 0.5 秒（第一個位元組 0＝對方），還沒停頓就結束
  for (let i = 0; i < 5; i++) {
    const pcm = Buffer.alloc(1 + 3200);
    for (let k = 0; k < 1600; k++) pcm.writeInt16LE(Math.round(Math.sin(k / 6) * 8000), 1 + k * 2);
    s.ws.send(pcm);
    await new Promise((r) => setTimeout(r, 100));
  }
  s.ws.send(JSON.stringify({ type: "end" }));
  await s.waitFor((m) => m.type === "ended");
  const { data: segs } = await admin().from("transcript_segments").select("speaker,text").eq("session_id", sessionId);
  expect(segs).toEqual([{ speaker: "other", text: INTRO }]);
  const { data: cards } = await admin().from("prompt_cards").select("id").eq("session_id", sessionId);
  expect(cards).toEqual([]);
  const { data: row } = await admin().from("sessions").select("stt_provider,usage").eq("id", sessionId).single();
  expect(row!.stt_provider).toBe("fake");
  expect(row!.usage.stt[0].seconds).toBeCloseTo(0.5, 1);
});
