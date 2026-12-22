// 交叉審查後補的計費測試：場次從網頁結束後即時連線不能繼續用；同時只能一場；計費以實際連線時間，不是 15 秒取樣。
import { expect, test } from "@playwright/test";
import { admin, createJobWithBank, signUp } from "./helpers";
import { accessToken, hostSocket } from "./ws";
import { TECH } from "../fixtures/personas";

async function startViaApi(page: import("@playwright/test").Page, jobId: string) {
  const res = await page.request.post("/api/sessions", { data: { jobId, kind: "live", language: "zh" } });
  expect(res.status()).toBe(200);
  return (await res.json()).sessionId as string;
}

test("計費：網頁結束場次後即時連線不能再用、最後一段時間補記；開新的一場會結束舊的；同時開兩場只會成立一場", async ({ page }) => {
  test.setTimeout(120_000);
  const { email, userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const token = await accessToken(email);
  const db = admin();

  // 0. 沒同意使用規範不能開即時協助；使用者也不能自己改同意欄位
  const noRules = await page.request.post("/api/sessions", { data: { jobId, kind: "live" } });
  expect(noRules.status()).toBe(403);
  expect((await noRules.json()).reason).toBe("rules");
  await db.from("profiles").update({ live_rules_accepted_at: new Date().toISOString() }).eq("id", userId);

  // 1. 不到一個計時週期（15 秒）就結束：以實際連線時間計費，不是 0
  const s0 = await startViaApi(page, jobId);
  const h0 = await hostSocket(token, s0);
  await page.waitForTimeout(4000);
  h0.send({ type: "end" });
  await h0.waitFor((m) => m.type === "ended");
  await expect.poll(async () => (await db.from("sessions").select("status,billable_seconds").eq("id", s0).single()).data, { timeout: 10_000 }).toMatchObject({ status: "ended" });
  const b0 = (await db.from("sessions").select("billable_seconds").eq("id", s0).single()).data!.billable_seconds;
  expect(b0).toBeGreaterThanOrEqual(4);
  expect(b0).toBeLessThanOrEqual(8);
  h0.close();

  // 2. 從網頁的備援路徑結束場次後，原本的即時連線再下指令：房間跟著結束，不產生提示卡；這段時間補記到場次與額度
  const { data: p1 } = await db.from("profiles").select("live_seconds_used").eq("id", userId).single();
  const s1 = await startViaApi(page, jobId);
  const h1 = await hostSocket(token, s1);
  await page.waitForTimeout(1500);
  expect((await page.request.post(`/api/sessions/${s1}/end`)).status()).toBe(200);
  expect((await db.from("sessions").select("status").eq("id", s1).single()).data!.status).toBe("ended");
  await page.waitForTimeout(3500); // 房間最多每 3 秒向資料庫確認一次狀態
  h1.send({ type: "typed_question", text: "結束後還想偷用的問題？" });
  const ended = await h1.waitFor((m) => m.type === "ended");
  expect(ended.reason).toBe("ended_elsewhere");
  await expect.poll(() => h1.closedCode(), { timeout: 5000 }).not.toBeNull();
  expect((await db.from("prompt_cards").select("id").eq("session_id", s1)).data).toHaveLength(0);
  await expect
    .poll(async () => (await db.from("sessions").select("billable_seconds").eq("id", s1).single()).data!.billable_seconds, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(4);
  const b1 = (await db.from("sessions").select("billable_seconds").eq("id", s1).single()).data!.billable_seconds;
  const { data: p2 } = await db.from("profiles").select("live_seconds_used").eq("id", userId).single();
  expect(p2!.live_seconds_used - p1!.live_seconds_used).toBe(b1);

  // 2b. 網頁結束後不再下任何指令：房間在下一次計時（每 15 秒）發現場次已結束，這段連線時間照樣補記
  const sT = await startViaApi(page, jobId);
  const hT = await hostSocket(token, sT);
  await page.waitForTimeout(6000);
  expect((await page.request.post(`/api/sessions/${sT}/end`)).status()).toBe(200);
  expect((await hT.waitFor((m) => m.type === "ended", 25_000)).reason).toBe("ended_elsewhere");
  await expect
    .poll(async () => (await db.from("sessions").select("billable_seconds").eq("id", sT).single()).data!.billable_seconds, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(6);
  hT.close();

  // 3. 開新的一場：舊的一場（例如另一個分頁）被結算，舊連線再下指令就結束
  const s2 = await startViaApi(page, jobId);
  const h2 = await hostSocket(token, s2);
  const s3 = await startViaApi(page, jobId);
  expect((await db.from("sessions").select("status").eq("id", s2).single()).data!.status).toBe("ended");
  expect((await db.from("sessions").select("status").eq("id", s3).single()).data!.status).toBe("active");
  await page.waitForTimeout(3500);
  h2.send({ type: "manual_trigger" });
  expect((await h2.waitFor((m) => m.type === "ended")).reason).toBe("ended_elsewhere");
  h2.close();

  // 4. 同時送出兩個開場請求：最後只有一場進行中
  const [r1, r2] = await Promise.all([
    page.request.post("/api/sessions", { data: { jobId, kind: "live" } }),
    page.request.post("/api/sessions", { data: { jobId, kind: "live" } }),
  ]);
  expect([r1.status(), r2.status()].every((c) => c === 200 || c === 409)).toBe(true);
  const { data: actives } = await db.from("sessions").select("id").eq("user_id", userId).eq("kind", "live").eq("status", "active");
  expect(actives).toHaveLength(1);

  // 5. 刪除場次不會讓用量歸零：帳本仍有紀錄
  const before = (await db.from("session_ledger").select("session_id").eq("user_id", userId)).data!.length;
  await page.goto(`/app/sessions/${s1}`);
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("delete-session").click();
  await expect(page).toHaveURL(new RegExp(`/app/jobs/${jobId}$`));
  expect((await db.from("sessions").select("id").eq("id", s1)).data).toHaveLength(0);
  const { data: led } = await db.from("session_ledger").select("billable_seconds,deleted_at").eq("session_id", s1).single();
  expect(led!.billable_seconds).toBe(b1);
  expect(led!.deleted_at).not.toBeNull();
  expect((await db.from("session_ledger").select("session_id").eq("user_id", userId)).data!.length).toBe(before);
});

test("模擬面試：同一場一次只處理一輪（中斷的鎖 60 秒後可重新取得）；每分鐘送出次數有上限；隨時可以結束", async ({ page }) => {
  test.setTimeout(90_000);
  const { userId } = await signUp(page);
  const jobId = await createJobWithBank(page, { ...TECH, key: "tech" });
  const db = admin();
  const res = await page.request.post("/api/sessions", { data: { jobId, kind: "mock", mode: "text", config: { type: "behavioral", minutes: 10 } } });
  expect(res.status()).toBe(200);
  const sid = (await res.json()).sessionId as string;
  const others = async () => (await db.from("transcript_segments").select("id").eq("session_id", sid).eq("speaker", "other")).data!.length;

  // 上一輪還在處理（鎖剛取得）→ 這一輪被擋下，不呼叫模型
  await db.from("sessions").update({ turn_lock_at: new Date().toISOString() }).eq("id", sid);
  const busy = await page.request.post(`/api/mock/${sid}/turn`, { data: {} });
  expect(busy.status()).toBe(429);
  expect((await busy.json()).busy).toBe(true);
  expect(await others()).toBe(0);

  // 鎖已超過 60 秒（上一輪中斷）→ 可以重新取得；處理完鎖會放開
  await db.from("sessions").update({ turn_lock_at: new Date(Date.now() - 120_000).toISOString() }).eq("id", sid);
  expect((await page.request.post(`/api/mock/${sid}/turn`, { data: {} })).status()).toBe(200);
  expect(await others()).toBe(1);
  expect((await db.from("sessions").select("turn_lock_at").eq("id", sid).single()).data!.turn_lock_at).toBeNull();

  // 同時送出多次：只會有一輪被處理或依序處理，不會同時跑兩輪造成逐字稿交錯
  const burst = await Promise.all(Array.from({ length: 4 }, () => page.request.post(`/api/mock/${sid}/turn`, { data: { answer: "同時送出的回答" } })));
  const ok = burst.filter((r) => r.status() === 200).length;
  expect(ok).toBeGreaterThanOrEqual(1);
  expect(burst.every((r) => r.status() === 200 || r.status() === 429)).toBe(true);
  const { data: segs } = await db.from("transcript_segments").select("seq,speaker").eq("session_id", sid).order("seq");
  const seqs = segs!.map((s) => s.seq);
  expect(new Set(seqs).size).toBe(seqs.length);
  expect(await others()).toBe(1 + ok);

  // 每分鐘上限 30 次（被擋下的也算；到這裡已送 2＋burst 次）：用完後即使沒有鎖也拒絕，並告知太頻繁
  await db.from("sessions").update({ turn_lock_at: new Date().toISOString() }).eq("id", sid);
  for (let i = 0; i < 30 - 2 - burst.length; i++) expect((await page.request.post(`/api/mock/${sid}/turn`, { data: {} })).status()).toBe(429);
  await db.from("sessions").update({ turn_lock_at: null }).eq("id", sid);
  const limited = await page.request.post(`/api/mock/${sid}/turn`, { data: {} });
  expect(limited.status()).toBe(429);
  expect((await limited.json()).busy).toBeUndefined();

  // 結束不需要鎖、也不受次數上限：次數已用完、上一輪還沒處理完，照樣能結束
  await db.from("sessions").update({ turn_lock_at: new Date().toISOString() }).eq("id", sid);
  expect((await page.request.post(`/api/mock/${sid}/turn`, { data: { end: true } })).status()).toBe(200);
  expect((await db.from("sessions").select("status").eq("id", sid).single()).data!.status).toBe("ended");
  void userId;
});
