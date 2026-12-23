// 第二版 AC15：所有頁面在 320 與 375 寬度塞入長資料都不壞版
import { expect, test } from "@playwright/test";
import { installFakeMedia } from "./audio";
import { admin, adminEmail, confirm, createJobWithBank, endLive, fault, inject, openView, signUp, startLive, testLogin } from "./helpers";
import { checkLayout } from "./layout";
import { TECH } from "../fixtures/personas";

const LONG_ZH = "負責跨部門協作與大型分散式系統的規劃、開發、上線與後續維運，並持續改善穩定度與效能。".repeat(4);
const LONG_WORD = "InternationalizationAndLocalizationPlatformEngineeringDepartment";
const LONG_COMPANY = `藍鯨支付國際股份有限公司台灣分公司 ${LONG_WORD}`;
const LONG_TITLE = "資深後端工程師（支付平台與風險控管系統開發組，需輪值）Senior Backend Engineer";

/** 每個類別各取一題（專業題多一個把握程度標籤，版面最擠），固定選法讓每次檢查的內容相同 */
async function sampleQuestions(jobId: string): Promise<string[]> {
  const { data, error } = await admin().from("questions").select("id,category").eq("job_id", jobId).order("sort");
  if (error) throw error;
  const byCategory = new Map(data.map((q) => [q.category, q.id as string]));
  return [...byCategory.values()];
}

test("公開頁面", async ({ page }) => {
  for (const [label, url] of [["home", "/"], ["login", "/login"], ["pricing", "/pricing"], ["download", "/download"], ["terms", "/terms"], ["privacy", "/privacy"], ["phone-pair", "/m"], ["guide", "/guide"], ["guide-ai", "/guide/ai-in-interviews"], ["guide-backend", "/guide/backend-engineer-questions"], ["guide-english", "/guide/english-interview"], ["guide-mock", "/guide/mock-interview"], ["guide-recording", "/guide/recording-and-privacy"], ["pricing-reason", "/pricing?reason=quota_live"], ["not-found", "/no-such-page"]]) {
    await page.goto(url);
    await page.locator("details").evaluateAll((ds) => ds.forEach((d) => ((d as HTMLDetailsElement).open = true)));
    await checkLayout(page, label);
  }
});

test("登入後的頁面塞入長資料", async ({ page }) => {
  test.setTimeout(240_000);
  await testLogin(page, `layout-${Date.now()}@example.test`);
  await expect(page).toHaveURL(/\/invite/);
  await checkLayout(page, "invite");
  await signUp(page, `layout-very-long-mail-address-for-testing-${Date.now()}@example.test`);
  await checkLayout(page, "jobs-empty");

  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const db = admin();
  const must = async (p: PromiseLike<{ error: unknown }>) => {
    const { error } = await p;
    if (error) throw error;
  };
  const { data: job } = await db.from("jobs").select("*").eq("id", jobId).single();
  const fit = { summary: LONG_ZH, matched: Array.from({ length: 6 }, () => ({ requirement: LONG_ZH, evidence: `${LONG_WORD} ${LONG_ZH}` })), gaps: [LONG_ZH, LONG_WORD], likelyProbes: [LONG_ZH, LONG_ZH] };
  await must(db.from("jobs").update({ company: LONG_COMPANY, title: LONG_TITLE, fit, interview_date: "2027-01-31", notes: LONG_ZH }).eq("id", jobId));
  const qs = await sampleQuestions(jobId);
  await must(db.from("questions").update({ text: LONG_ZH, draft: `${LONG_ZH}\n${LONG_WORD}`, key_points: [LONG_ZH, LONG_WORD], missing_facts: [LONG_ZH], status: "finalized" }).in("id", qs));

  // 第二個職缺才會進到下方的清單
  await must(db.from("jobs").insert({ user_id: job!.user_id, company: LONG_COMPANY, title: LONG_TITLE, category: "tech", language: "zh", jd_text: LONG_ZH, resume_id: job!.resume_id }));
  await page.goto("/app");
  await expect(page.getByTestId("job-list")).toBeVisible();
  await checkLayout(page, "jobs");
  await page.goto("/app/jobs/new");
  await checkLayout(page, "job-new");
  await page.getByRole("radio", { name: "貼上文字" }).click();
  await checkLayout(page, "job-new-paste");
  await page.goto(`/app/jobs/${jobId}`);
  await page.locator("details").evaluateAll((ds) => ds.forEach((d) => ((d as HTMLDetailsElement).open = true)));
  await checkLayout(page, "job");
  await page.goto(`/app/jobs/${jobId}?q=${qs[0]}`);
  await expect(page.getByTestId("answer")).toBeVisible();
  await checkLayout(page, "job-answer");
  await page.goto("/app/settings");
  await checkLayout(page, "settings");

  // 長報告：直接寫入一場已結束的場次
  const dim = { score: 3, reason: LONG_ZH };
  const ai = { overall: 3, dimensions: { relevance: dim, structure: dim, specificity: dim, fit: dim, delivery: dim }, perQuestion: Array.from({ length: 3 }, () => ({ question: LONG_ZH, testing: LONG_ZH, covered: LONG_ZH, missed: LONG_ZH, quote: LONG_ZH, rewrite: `${LONG_ZH}${LONG_WORD}` })), nextSteps: Array.from({ length: 3 }, () => ({ title: LONG_TITLE, detail: LONG_ZH, retryQuestion: LONG_ZH })), englishIssues: [LONG_WORD] };
  await page.goto(`/app/jobs/${jobId}/mock`);
  await expect(page.locator('[data-testid="mock-setup"][data-ready="1"]')).toBeVisible();
  await checkLayout(page, "mock-setup");
  await page.getByRole("radio", { name: "文字" }).click();
  await page.getByTestId("start-mock").click();
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]').first()).toBeVisible();
  await page.getByTestId("mock-answer").fill(LONG_ZH);
  await page.getByTestId("mock-send").click();
  await expect(page.getByTestId("mock-chat").locator('[data-speaker="other"]')).toHaveCount(2);
  await checkLayout(page, "mock-running");
  await confirm(page, "end-mock");
  await expect(page).toHaveURL(/\/app\/sessions\//, { timeout: 20_000 });
  await expect(page.getByTestId("report-ready")).toBeVisible({ timeout: 60_000 });
  const sid = page.url().split("/app/sessions/")[1].split("?")[0];
  const { data: s } = await db.from("sessions").select("report").eq("id", sid).single();
  await must(db.from("sessions").update({ report: { ...(s!.report as object), ai } }).eq("id", sid));
  await must(db.from("transcript_segments").insert(Array.from({ length: 20 }, (_, i) => ({ session_id: sid, user_id: job!.user_id, seq: 1000 + i, speaker: i % 2 ? "self" : "other", text: i % 3 ? LONG_ZH : LONG_WORD, t_ms: 3_600_000 + i }))));
  await page.reload();
  await page.locator("details").evaluateAll((ds) => ds.forEach((d) => ((d as HTMLDetailsElement).open = true)));
  await checkLayout(page, "report");
  await page.goto("/app/history");
  await checkLayout(page, "history");
});

test("正式面試、程式題與手機畫面", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await installFakeMedia(page, { other: "room", self: "room" });
  await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  await admin().from("jobs").update({ company: LONG_COMPANY, title: LONG_TITLE }).eq("id", jobId);
  const qs = await sampleQuestions(jobId);
  const { error } = await admin().from("questions").update({ text: `${LONG_WORD} ${LONG_ZH}`, draft: `${LONG_ZH}\n${LONG_WORD}`, key_points: [LONG_ZH, LONG_WORD], status: "finalized" }).in("id", qs);
  if (error) throw error;
  await page.goto(`/app/jobs/${jobId}/live`);
  await expect(page.getByTestId("live-rules")).toBeVisible();
  await checkLayout(page, "live-rules");
  await startLive(page, jobId, { beforeStart: (p) => checkLayout(p, "live-setup") });
  // 滿版：蓋住網站選單，內容再長也不把整頁撐高（手機與電腦都是）
  for (const size of [{ width: 375, height: 667 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    expect(await page.getByTestId("live-shell").boundingBox()).toEqual({ x: 0, y: 0, ...size });
  }
  await checkLayout(page, "live-standby");

  await openView(page, "看定稿答案");
  await checkLayout(page, "live-finalized");
  await openView(page, "接上手機");
  await page.getByTestId("create-pair").click();
  const code = (await page.getByTestId("pair-code").textContent())!.trim();
  await checkLayout(page, "live-phone-tab");
  const phone = await (await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 375, height: 667 } })).newPage();
  await phone.goto(`/m?c=${code}`);
  await expect(phone.getByTestId("phone-standby")).toBeVisible();

  await page.getByRole("button", { name: "回到提示" }).click();
  for (let i = 0; i < 6; i++) await inject(page, "other", `第 ${i + 1} 題：${LONG_ZH.slice(0, 80)}你會怎麼處理？`);
  await expect(page.getByTestId("card-history").locator("li")).toHaveCount(6);
  await expect(page.getByTestId("prompt-card").first()).toHaveAttribute("data-status", "complete");
  await checkLayout(page, "live-card");
  await page.getByRole("button", { name: "看完整答案" }).click();
  await checkLayout(page, "live-card-full");
  await page.getByTestId("open-more").click();
  await checkLayout(page, "live-more");
  await page.keyboard.press("Escape");
  await openView(page, "看逐字稿");
  await checkLayout(page, "live-transcript");
  await expect(phone.getByTestId("prompt-card")).toHaveAttribute("data-status", "complete");
  await checkLayout(phone, "phone-card");

  await openView(page, "程式題");
  await checkLayout(page, "live-code-input");
  await fault(page, "ai");
  await fault(page, "stt");
  await expect(page.getByTestId("banner-stt")).toBeVisible();
  await checkLayout(page, "live-degraded");
  await fault(page, "ai", false);
  await fault(page, "stt", false);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "回到提示" }).click();
  expect(await page.getByTestId("live-shell").boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
  await expect(page.getByTestId("typed-question")).toBeInViewport(); // 聽不到時自動打開輸入框
  if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/live-desktop.png` });
  await endLive(page);
  await checkLayout(phone, "phone-ended");
  await checkLayout(page, "live-report");
});

test("管理頁", async ({ page }) => {
  // 很長的信箱：同時出現在使用者與候補名單兩張表
  const email = `layout-very-long-mail-address-for-the-admin-tables-${Date.now()}@example.test`;
  const { data: u, error } = await admin().auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  const prof = await admin().from("profiles").upsert({ id: u.user.id, email });
  if (prof.error) throw prof.error;
  const { data: plan } = await admin().from("plan_configs").select("id").limit(1).single();
  const w = await admin().from("waitlist").insert({ user_id: u.user.id, plan_id: plan!.id, note: LONG_ZH });
  if (w.error) throw w.error;
  await testLogin(page, adminEmail(), "/admin");
  await expect(page).toHaveURL(/\/admin/);
  await expect(page.getByTestId("admin-waitlist")).toContainText(email);
  await checkLayout(page, "admin");
});
