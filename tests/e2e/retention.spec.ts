// 完成條件 12：刪除與保存
import { expect, test, type Page } from "@playwright/test";
import { admin, confirm, createJobWithBank, endLive, inject, signUp, startLive, writeTemp } from "./helpers";
import { installFakeMedia } from "./audio";
import { TECH } from "../fixtures/personas";

/** 預設以「分頁聲音」擷取對方（錄音只在這種情況保存）；other: "device" 時對方來自麥克風類裝置 */
async function liveWithQuestion(page: Page, jobId: string, q: string, other: "device" | "tab" = "tab", beforeStart?: (p: Page) => Promise<void>) {
  const sid = await startLive(page, jobId, { other, beforeStart });
  await inject(page, "other", q);
  await expect(page.getByTestId("prompt-card").first()).toHaveAttribute("data-status", "complete");
  await page.waitForTimeout(1500); // 讓錄音（若有開啟）收到幾段聲音
  await endLive(page);
  return sid;
}

const listRecordings = async (userId: string) => (await admin().storage.from("recordings").list(userId)).data ?? [];

test("自己的錄音預設不保存；開啟後只存自己的錄音；滿 30 天由排程刪除，逐字稿與報告保留；可刪除單場", async ({ page }) => {
  test.setTimeout(150_000);
  await installFakeMedia(page, { other: "speech", self: "room" });
  const { userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });

  // 預設：不保存
  const sid1 = await liveWithQuestion(page, jobId, "請先簡單自我介紹。");
  await expect(page.getByTestId("report-ready")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("recording")).toHaveCount(0);
  expect((await admin().from("sessions").select("recording_path").eq("id", sid1).single()).data!.recording_path).toBeNull();
  expect(await listRecordings(userId)).toHaveLength(0);
  // 沒開啟時，就算直接呼叫上傳 API 也會被拒絕
  const denied = await page.request.post(`/api/sessions/${sid1}/recording`, { headers: { "content-type": "audio/webm" }, data: Buffer.from("x") });
  expect(denied.status()).toBe(403);

  // 在設定開啟「保存我自己的錄音」
  await page.goto("/app/settings");
  await expect(page.locator('[data-testid="settings-form"][data-ready="1"]')).toBeVisible();
  await expect(page.getByTestId("save-own-audio")).not.toBeChecked();
  await page.getByTestId("save-own-audio").check();
  await expect(page.getByTestId("settings-status")).toHaveText("已儲存");
  expect((await admin().from("profiles").select("settings").eq("id", userId).single()).data!.settings.save_own_audio).toBe(true);

  const sid2 = await liveWithQuestion(page, jobId, "請談談你最近做過最有挑戰的專案？");
  await expect(page.getByTestId("recording")).toBeVisible({ timeout: 20_000 });
  const { data: s2 } = await admin().from("sessions").select("recording_path,recording_expires_at,ended_at").eq("id", sid2).single();
  expect(s2!.recording_path).toBe(`${userId}/${sid2}.webm`);
  const days = (new Date(s2!.recording_expires_at).getTime() - new Date(s2!.ended_at).getTime()) / 86400_000;
  expect(Math.abs(days - 30)).toBeLessThan(0.01);
  const sid3 = await liveWithQuestion(page, jobId, "你為什麼想離開目前的公司？");
  await expect(page.getByTestId("recording")).toBeVisible({ timeout: 20_000 });

  // 對方的聲音來自麥克風類裝置（可能同處一室或喇叭外放）：開始前提示不保存，這場也真的沒有錄音
  const sidDev = await liveWithQuestion(page, jobId, "請說明你的優點。", "device", async (p) => {
    await expect(p.getByTestId("own-audio-skipped")).toBeVisible();
  });
  await expect(page.getByTestId("report-ready")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("recording")).toHaveCount(0);
  expect((await admin().from("sessions").select("recording_path").eq("id", sidDev).single()).data!.recording_path).toBeNull();

  // 儲存桶裡只有自己的錄音：每場一個檔案，沒有任何對方聲音的檔案
  const files = await listRecordings(userId);
  expect(files.map((f) => f.name).sort()).toEqual([`${sid2}.webm`, `${sid3}.webm`].sort());
  for (const f of files) expect(Number(f.metadata?.size ?? 0)).toBeGreaterThan(0);

  // 排程：沒有密鑰被拒絕
  expect((await page.request.get("/api/cron/purge-recordings")).status()).toBe(401);
  expect((await page.request.get("/api/cron/purge-recordings", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  // sid2 到期，sid3 還沒
  await admin().from("sessions").update({ recording_expires_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", sid2);
  const cron = await page.request.get("/api/cron/purge-recordings", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  expect(cron.status()).toBe(200);
  expect((await cron.json()).purged).toBeGreaterThanOrEqual(1);
  expect((await admin().storage.from("recordings").download(`${userId}/${sid2}.webm`)).error).not.toBeNull();
  expect((await listRecordings(userId)).map((f) => f.name)).toEqual([`${sid3}.webm`]);
  expect((await admin().from("sessions").select("recording_path").eq("id", sid2).single()).data!.recording_path).toBeNull();
  // 逐字稿與報告保留
  await page.goto(`/app/sessions/${sid2}`);
  await expect(page.getByTestId("report-ready")).toBeVisible();
  await expect(page.getByTestId("report-transcript")).toContainText("最有挑戰的專案");
  await expect(page.getByTestId("recording")).toHaveCount(0);

  // 刪除單場：逐字稿、提示卡、報告與錄音檔一併刪除
  await page.goto(`/app/sessions/${sid3}`);
  await confirm(page, "delete-session");
  await expect(page).toHaveURL(new RegExp(`/app/jobs/${jobId}$`));
  expect((await admin().from("sessions").select("id").eq("id", sid3)).data).toHaveLength(0);
  expect((await admin().from("transcript_segments").select("id").eq("session_id", sid3)).data).toHaveLength(0);
  expect((await admin().from("prompt_cards").select("id").eq("session_id", sid3)).data).toHaveLength(0);
  expect(await listRecordings(userId)).toHaveLength(0);
});

test("刪除整個職缺：題目、場次、逐字稿、報告、錄音與履歷檔一併刪除", async ({ page }) => {
  test.setTimeout(120_000);
  await installFakeMedia(page, { other: "speech", self: "room" });
  const { userId } = await signUp(page);
  // 以上傳檔案的方式建立職缺，讓儲存桶裡有履歷檔
  await page.goto("/app/jobs/new");
  await page.getByLabel("公司").fill(TECH.company);
  await page.getByLabel("職稱").fill(TECH.title);
  await page.getByLabel("職務類別").selectOption("tech");
  await page.getByLabel("履歷檔案").setInputFiles(writeTemp("resume.txt", TECH.resume));
  await page.getByLabel("職缺描述（JD）").fill(TECH.jd);
  await page.getByRole("button", { name: "建立職缺" }).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const jobId = page.url().split("/").pop()!;
  await page.getByTestId("generate-bank").click();
  await expect(page.getByTestId("question").first()).toBeVisible({ timeout: 30_000 });
  const { data: job } = await admin().from("jobs").select("resume_id").eq("id", jobId).single();
  const { data: resume } = await admin().from("resumes").select("file_path").eq("id", job!.resume_id).single();
  expect(resume!.file_path).toBeTruthy();
  expect((await admin().storage.from("resumes").list(userId)).data!.length).toBe(1);

  // 履歷資料列使用者自己改得到：把路徑改成別人的檔案，刪除職缺也不能刪到那個檔案
  const other = `someone-else-${Date.now()}`;
  await admin().storage.from("resumes").upload(`${other}/resume.txt`, Buffer.from(TECH.resume), { contentType: "text/plain" });
  await page.goto("/app/jobs/new");
  await page.getByLabel("公司").fill("另一家公司");
  await page.getByLabel("職稱").fill(TECH.title);
  await page.getByRole("radio", { name: "貼上文字" }).click();
  await page.getByLabel("履歷文字").fill(TECH.resume);
  await page.getByLabel("職缺描述（JD）").fill(TECH.jd);
  await page.getByRole("button", { name: "建立職缺" }).click();
  await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const { data: job2 } = await admin().from("jobs").select("resume_id").eq("id", page.url().split("/").pop()!).single();
  await admin().from("resumes").update({ file_path: `${other}/resume.txt` }).eq("id", job2!.resume_id);
  await confirm(page, "delete-job");
  await expect(page).toHaveURL(/\/app\?deleted=1$/, { timeout: 20_000 });
  expect((await admin().storage.from("resumes").list(other)).data).toHaveLength(1);
  await admin().storage.from("resumes").remove([`${other}/resume.txt`]);

  const { data: prof } = await admin().from("profiles").select("settings").eq("id", userId).single();
  await admin().from("profiles").update({ settings: { ...prof!.settings, save_own_audio: true } }).eq("id", userId);
  const sid = await liveWithQuestion(page, jobId, "請先簡單自我介紹。");
  await expect(page.getByTestId("recording")).toBeVisible({ timeout: 20_000 });
  expect(await listRecordings(userId)).toHaveLength(1);

  await page.goto(`/app/jobs/${jobId}`);
  await confirm(page, "delete-job");
  await expect(page).toHaveURL(/\/app\?deleted=1$/, { timeout: 20_000 });
  const db = admin();
  expect((await db.from("jobs").select("id").eq("id", jobId)).data).toHaveLength(0);
  expect((await db.from("questions").select("id").eq("job_id", jobId)).data).toHaveLength(0);
  expect((await db.from("sessions").select("id").eq("job_id", jobId)).data).toHaveLength(0);
  expect((await db.from("transcript_segments").select("id").eq("session_id", sid)).data).toHaveLength(0);
  expect((await db.from("prompt_cards").select("id").eq("session_id", sid)).data).toHaveLength(0);
  expect((await db.from("session_metrics").select("id").eq("session_id", sid)).data).toHaveLength(0);
  expect((await db.from("resumes").select("id").eq("id", job!.resume_id)).data).toHaveLength(0);
  expect((await db.storage.from("resumes").list(userId)).data).toHaveLength(0);
  expect(await listRecordings(userId)).toHaveLength(0);
});
