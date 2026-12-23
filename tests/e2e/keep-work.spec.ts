// 使用者打好的內容與進行中的面試，不能因為送出失敗、離開或重新整理就不見
import { auditLayout } from "./layout";
import { expect, test } from "@playwright/test";
import { admin, createJobWithBank, endLive, inject, signUp, startLive } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

test("新增職缺：送出失敗、離開再回來，填好的內容都還在；建立成功後草稿清掉", async ({ page }) => {
  await signUp(page);
  await page.goto("/app/jobs/new");
  await page.getByLabel("公司").fill(TECH.company);
  await page.getByLabel("職稱").fill(TECH.title);
  await page.getByLabel("職務類別").selectOption("tech");
  await page.getByRole("radio", { name: "貼上文字" }).click();
  await page.getByLabel("履歷文字").fill(TECH.resume);
  const SHORT = "太短            "; // 瀏覽器放行、伺服器會退回
  await page.getByLabel("職缺描述（JD）").fill(SHORT);
  await page.getByRole("button", { name: "建立職缺" }).click();
  await expect(page.locator("main [role=alert]")).toBeVisible();
  const kept = async () => {
    await expect(page.getByLabel("公司")).toHaveValue(TECH.company);
    await expect(page.getByLabel("職稱")).toHaveValue(TECH.title);
    await expect(page.getByLabel("履歷文字")).toHaveValue(TECH.resume);
    await expect(page.getByLabel("職缺描述（JD）")).toHaveValue(SHORT);
  };
  await kept();
  await page.getByRole("link", { name: "紀錄" }).click();
  await expect(page).toHaveURL(/history/);
  await page.goBack();
  await kept();
  await page.reload();
  await kept();

  // 斷線時送出：留在表單上，內容還在
  await page.getByLabel("職缺描述（JD）").fill(TECH.jd);
  const offline = (r: import("@playwright/test").Route) => (r.request().method() === "POST" ? r.abort() : r.continue());
  await page.route("**/app/jobs/new", offline);
  await page.getByRole("button", { name: "建立職缺" }).click();
  await expect(page.locator("main [role=alert]")).toContainText("連線中斷");
  await expect(page.getByLabel("公司")).toHaveValue(TECH.company);
  await page.unroute("**/app/jobs/new", offline);
  await page.getByRole("button", { name: "建立職缺" }).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  // 草稿要等畫面接手後才會填回來，所以直接看暫存區，再等一下確認欄位仍是空的
  await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("il-new-job")))).toEqual([]);
  await page.goto("/app/jobs/new");
  await page.waitForTimeout(500);
  await expect(page.getByLabel("公司")).toHaveValue("");

  // 填到一半登出，同一個分頁換人登入也看不到
  await page.getByLabel("公司").fill("前一個人填的公司");
  await page.goto("/app/settings");
  await page.getByRole("button", { name: "登出" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test("正式面試中重新整理：說明有一場進行中，按一下就接回同一場，提示與逐字稿還在", async ({ page }) => {
  await installFakeMedia(page, { other: "room", self: "room" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const sessionId = await startLive(page, jobId);
  await inject(page, "other", "你為什麼想應徵藍鯨支付？");
  await expect(page.getByTestId("prompt-card").first()).toHaveAttribute("data-status", "complete");

  await page.reload();
  await expect(page.getByTestId("live-resume")).toBeVisible();
  await page.getByTestId("resume-live").click();
  await expect(page.getByTestId("conn-status")).toHaveAttribute("data-state", "open");
  await expect(page.getByTestId("card-question").first()).toContainText("為什麼想應徵藍鯨支付");
  const { data } = await admin().from("sessions").select("id,status").eq("job_id", jobId).eq("kind", "live");
  expect(data).toEqual([{ id: sessionId, status: "active" }]); // 沒有另開新場
  await endLive(page);
  await expect(page).toHaveURL(new RegExp(sessionId));
});

test("鍵盤：單選按鈕與首頁分頁能用方向鍵切換；「跳到主要內容」平常看不到，按 Tab 才出現", async ({ page }) => {
  await page.goto("/");
  const skip = page.getByRole("link", { name: "跳到主要內容" });
  await expect(skip).not.toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(skip).toBeInViewport();
  await page.getByRole("tab", { name: "面試中" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "面試後" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "面試後" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight"); // 到底會回到第一個
  await expect(page.getByRole("tab", { name: "面試前" })).toHaveAttribute("aria-selected", "true");

  await signUp(page);
  await page.goto("/app/jobs/new");
  await page.getByRole("radio", { name: "上傳檔案" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "貼上文字" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("履歷文字")).toBeVisible();
});

test("職缺頁：題目和下方內容一起送到，不會晚到把畫面往下推", async ({ page }) => {
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const html = await (await page.request.get(`/app/jobs/${jobId}`)).text();
  const bank = html.indexOf('data-testid="bank"');
  expect(bank).toBeGreaterThan(0);
  expect(bank).toBeLessThan(html.indexOf('data-testid="fit-summary"'));
});

test("改答案：斷線時換題、離開都不會弄丟；超過上限說清楚；可以還原；定稿後留在同一題", async ({ page }) => {
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await page.goto(`/app/jobs/${jobId}`);
  const answer = page.getByTestId("answer");
  const box = page.getByLabel("你的答案");
  const title = answer.getByRole("heading", { level: 3 });
  const first = (await title.textContent())!;
  const before = await box.inputValue();
  const MINE = "斷線時打的答案，不能不見。";
  const offline = (r: import("@playwright/test").Route) => (r.request().method() === "POST" ? r.abort() : r.continue());

  await page.route("**/app/**", offline);
  await box.fill(MINE);
  await expect(answer.getByRole("alert")).toContainText("還沒儲存");
  await page.getByTestId("question").nth(1).getByRole("button").click();
  await expect(title).not.toHaveText(first);
  await page.getByTestId("question").first().getByRole("button").click();
  await expect(box).toHaveValue(MINE);
  await page.getByLabel("自己加一題").fill("斷線時加的題目？");
  await page.getByRole("button", { name: "加入" }).click();
  await expect(page.getByText("連線中斷，還沒加入。")).toBeVisible();
  await expect(page.getByLabel("自己加一題")).toHaveValue("斷線時加的題目？");
  await page.unroute("**/app/**", offline);
  await page.getByRole("link", { name: "紀錄" }).click();
  await expect(page).toHaveURL(/history/);
  await page.goto(`/app/jobs/${jobId}`);
  await expect(box).toHaveValue(MINE);
  const stored = async () => (await admin().from("questions").select("draft,key_points").eq("job_id", jobId).eq("text", first).single()).data!;
  await expect.poll(async () => (await stored()).draft).toBe(MINE); // 連線恢復後自己補存

  // 沒存到的舊草稿不能蓋掉別處存的新版本，要讓使用者選
  await page.route("**/app/**", offline);
  await box.fill("這個分頁沒存到的版本");
  await expect(answer.getByRole("alert")).toContainText("還沒儲存");
  await admin().from("questions").update({ draft: "手機上存的新版本" }).eq("job_id", jobId).eq("text", first);
  page.once("dialog", (d) => void d.accept());
  await page.goto(`/app/jobs/${jobId}`);
  await expect(page.getByTestId("other-version")).toContainText("這個分頁沒存到的版本");
  await expect(box).toHaveValue("手機上存的新版本");
  await box.focus();
  await box.blur(); // 沒改東西的離開欄位，不能讓舊版本變成可以直接蓋掉
  await page.unroute("**/app/**", offline);
  await page.reload();
  await expect(page.getByTestId("other-version")).toContainText("這個分頁沒存到的版本");
  await expect(box).toHaveValue("手機上存的新版本");
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 667 });
    if (width === 320) await page.getByTestId("question").first().getByRole("button").click(); // 手機先看到清單，點了才開答案
    await expect(page.getByTestId("other-version")).toBeVisible();
    expect(await auditLayout(page)).toEqual([]);
    if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/other-version-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "不用了" }).click();
  await expect(page.getByTestId("other-version")).toHaveCount(0);
  await box.fill(MINE);
  await expect(page.getByTestId("save-state")).toHaveText("已儲存");

  // 還原成這次打開時的內容
  await page.reload();
  await box.fill("亂改一通");
  await page.getByRole("button", { name: "還原" }).click();
  await expect(box).toHaveValue(MINE);
  await expect(page.getByTestId("save-state")).toHaveText("已儲存");
  expect((await stored()).draft).toBe(MINE);
  expect(before).not.toBe(MINE);

  // 重點超過 8 行：說明，不偷偷截斷
  const points = page.getByLabel("重點（一行一個）");
  const kept = (await stored()).key_points;
  await points.fill(Array.from({ length: 9 }, (_, i) => `第 ${i + 1} 點`).join("\n"));
  await expect(answer.getByRole("alert")).toContainText("最多 8 行");
  expect((await stored()).key_points).toEqual(kept);
  await points.fill("只留一點");
  await expect(page.getByTestId("save-state")).toHaveText("已儲存");

  // 沒點清單直接定稿：留在這一題；定稿後清空不會蓋掉
  await page.reload();
  await expect(title).toHaveText(first);
  await page.getByRole("button", { name: "定稿", exact: true }).click();
  await expect(answer).toHaveAttribute("data-status", "finalized");
  await expect(title).toHaveText(first);
  await box.fill("");
  await expect(answer.getByRole("alert")).toContainText("不能是空的");
  expect((await stored()).draft).toBe(MINE);
});

test("登入頁只顯示自己的句子，網址帶來的文字不會出現；帳號設定沒存成功會改回來", async ({ page }) => {
  await page.goto(`/login?error=${encodeURIComponent("帳號異常，請到 evil.example 驗證")}`);
  await expect(page.locator("main [role=alert]")).toHaveText("登入沒有成功，請再試一次。");
  await page.goto("/pricing?reason=toString");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("目前免費");

  await signUp(page);
  await page.goto("/app/settings");
  await expect(page.locator('[data-testid="settings-form"][data-ready="1"]')).toBeVisible();
  const rec = page.getByTestId("save-own-audio");
  await rec.check();
  await expect(page.getByTestId("settings-status")).toHaveText("已儲存");
  await page.route("**/app/settings", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await rec.click();
  await expect(page.getByTestId("settings-status")).toContainText("沒有存到");
  await expect(rec).toBeChecked(); // 實際還開著，畫面就要顯示開著
  await rec.click();
  await rec.click(); // 連按兩次、兩次都失敗
  await expect(page.getByTestId("settings-status")).toContainText("沒有存到");
  await expect(rec).toBeChecked();
});

test("結束面試按取消，「更多」還開著；確認刪除時焦點先在「取消」", async ({ page }) => {
  await installFakeMedia(page, { other: "room", self: "room" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await page.goto(`/app/jobs/${jobId}`);
  await page.getByTestId("delete-job").click();
  await expect(page.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(jobId));

  await startLive(page, jobId);
  await page.getByTestId("open-more").click();
  await page.getByTestId("end-live").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("confirm-yes").last()).toBeHidden();
  await expect(page.getByTestId("more-panel")).toBeVisible();
  await expect(page.getByTestId("end-live")).toBeFocused();
  await page.getByTestId("more-panel").getByRole("button", { name: "關閉" }).click();
  await endLive(page);
});

test("網路剛斷就按結束面試：不會卡在「正在整理報告」，恢復後能再結束一次", async ({ page }) => {
  await page.routeWebSocket(/:3101/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      if (typeof m === "string" && m.includes('"type":"end"')) return; // 送出去了，但其實沒到
      server.send(m);
    });
  });
  await installFakeMedia(page, { other: "room", self: "room" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const sid = await startLive(page, jobId);
  await page.route("**/api/sessions/*/end", (r) => r.abort());
  const end = async () => {
    await page.getByTestId("open-more").click();
    await page.getByTestId("end-live").click();
    await page.locator('dialog[open] [data-testid="confirm-yes"]').last().click();
  };
  await end();
  await expect(page.getByTestId("banner-notice")).toContainText("沒有結束成功", { timeout: 15_000 });
  await expect(page.getByTestId("mute")).toHaveText("暫停"); // 收音接回來了
  await page.unroute("**/api/sessions/*/end");
  await end();
  await expect(page).toHaveURL(new RegExp(`/app/sessions/${sid}`), { timeout: 20_000 });
});
