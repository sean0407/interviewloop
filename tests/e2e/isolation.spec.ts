// 完成條件 9：即時場次頻道與 API 的隔離（資料列與檔案的隔離見 tests/integration/rls.test.ts）
import { expect, test } from "@playwright/test";
import { admin, createJobWithBank, inject, signUp, startLive } from "./helpers";
import { accessToken, hello, hostSocket, viewerSocket } from "./ws";
import { installFakeMedia } from "./audio";
import { MARKETING, TECH } from "../fixtures/personas";

test("即時場次頻道：A 連不上 B 的場次；偽造或他人的手機權杖無效；手機端只能看，不能下指令", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await installFakeMedia(page, { other: "room", self: "room" });
  const B = await signUp(page);
  const bJob = await createJobWithBank(page, { ...TECH, key: "tech" });
  const bSession = await startLive(page, bJob);

  const ctxA = await browser.newContext();
  const pa = await ctxA.newPage();
  await installFakeMedia(pa, { other: "room", self: "room" });
  const A = await signUp(pa);
  const aJob = await createJobWithBank(pa, { ...MARKETING, key: "marketing_sales" });
  const aSession = await startLive(pa, aJob);
  const aToken = await accessToken(A.email);

  // A 以自己的登入權杖要當 B 場次的主控端 → 拒絕（4003）
  const r1 = await hello({ role: "host", token: aToken, sessionId: bSession, lastSeq: 0 });
  expect(r1.code).toBe(4003);
  expect(r1.messages.find((m) => m.type === "ready")).toBeUndefined();
  // 沒有權杖、亂填權杖 → 拒絕
  expect((await hello({ role: "host", token: "", sessionId: bSession })).code).toBe(4003);
  expect((await hello({ role: "host", token: "not-a-jwt", sessionId: bSession })).code).toBe(4003);
  // 偽造的手機端權杖 → 拒絕
  expect((await hello({ role: "viewer", viewerToken: `${bSession}.deadbeef` })).code).toBe(4003);
  // A 自己的場次可以連（確認上面的拒絕不是因為伺服器沒開）
  const own = await hello({ role: "host", token: aToken, sessionId: aSession, lastSeq: 0 });
  expect(own.messages.find((m) => m.type === "ready")).toBeTruthy();

  // A 用 API 對 B 的場次做事 → 一律找不到
  const req = pa.request;
  expect((await req.post(`/api/sessions/${bSession}/pair`)).status()).toBe(404);
  expect((await req.post(`/api/sessions/${bSession}/metric`, { data: { name: "client_card_render_ms", value: 1 } })).status()).toBe(404);
  expect((await req.post(`/api/mock/${bSession}/turn`, { data: {} })).status()).toBe(404);
  expect((await req.post("/api/sessions", { data: { jobId: bJob, kind: "live" } })).status()).toBe(404);
  await admin().from("profiles").update({ settings: { save_own_audio: true } }).eq("id", A.userId);
  expect((await req.post(`/api/sessions/${bSession}/recording`, { headers: { "content-type": "audio/webm" }, data: Buffer.from("x") })).status()).toBe(404);
  expect((await req.post(`/api/sessions/${bSession}/end`)).status()).toBe(404);
  for (const path of [`/app/sessions/${bSession}`, `/app/jobs/${bJob}`, `/app/jobs/${bJob}/live`, `/app/jobs/${bJob}/mock`]) {
    expect((await pa.goto(path))!.status(), path).toBe(404);
  }
  expect((await admin().from("sessions").select("status").eq("id", bSession).single()).data!.status).toBe("active");

  // A 的手機端權杖只會連到 A 的場次
  const aPair = await (await req.post(`/api/sessions/${aSession}/pair`)).json();
  const aClaim = await (await req.post("/api/pair/claim", { data: { code: aPair.code } })).json();
  expect(aClaim.sessionId).toBe(aSession);
  const aView = await hello({ role: "viewer", viewerToken: aClaim.viewerToken });
  const snap = aView.messages.find((m) => m.type === "ready") as { sessionId?: string } | undefined;
  expect(snap).toBeTruthy();
  if (snap?.sessionId) expect(snap.sessionId).toBe(aSession);

  // B 的手機端：只能看，送任何指令（含聲音）都不會被執行
  const bPair = await (await page.request.post(`/api/sessions/${bSession}/pair`)).json();
  const bClaim = await (await page.request.post("/api/pair/claim", { data: { code: bPair.code } })).json();
  const before = (await admin().from("transcript_segments").select("id").eq("session_id", bSession)).data!.length;
  const viewer = await hello({ role: "viewer", viewerToken: bClaim.viewerToken }, (ws) => {
    ws.send(JSON.stringify({ type: "test_inject", speaker: "other", text: "手機端偷塞的問題？" }));
    ws.send(JSON.stringify({ type: "typed_question", text: "手機端偷塞的問題？" }));
    ws.send(JSON.stringify({ type: "manual_trigger" }));
    ws.send(JSON.stringify({ type: "auto", auto: false }));
    ws.send(Buffer.alloc(1281, 1));
    ws.send(JSON.stringify({ type: "end" }));
  });
  expect(viewer.messages.find((m) => m.type === "ready")).toBeTruthy();
  await page.waitForTimeout(1000);
  const { data: bs } = await admin().from("sessions").select("status").eq("id", bSession).single();
  expect(bs!.status).toBe("active");
  expect((await admin().from("transcript_segments").select("id").eq("session_id", bSession)).data!.length).toBe(before);
  expect((await admin().from("prompt_cards").select("id").eq("session_id", bSession)).data).toHaveLength(0);
  // 手機端送的「改成手動」沒有生效，仍是「聽到就提示」
  await expect(page.getByTestId("pick-auto")).toHaveAttribute("aria-checked", "true");

  // 手機端只收到提示卡與狀態：連線時的快照與之後的推送都不含逐字稿、即時字幕、定稿擬答全文、程式題目
  const vs = await viewerSocket(bClaim.viewerToken);
  const ready = vs.messages.find((m) => m.type === "ready")!;
  for (const k of ["transcript", "finalized", "codeProblem"]) expect(ready, k).not.toHaveProperty(k);
  expect(ready).toHaveProperty("cards");

  // 主控端照常運作，且 B 的提示只進 B 的頁面，不會出現在 A 的頁面
  await inject(page, "other", "請談談你最近做過最有挑戰的專案？");
  await expect(page.getByTestId("prompt-card").first()).toHaveAttribute("data-status", "complete");
  await vs.waitFor((m) => m.type === "card" && (m.card as { status?: string }).status === "complete");
  const leaked = vs.messages.filter((m) => ["transcript", "partial", "question_detected"].includes(String(m.type)));
  expect(leaked).toEqual([]);

  // 程式題：主控端拿到題目全文；手機只拿到考點與步驟，沒有題目全文與程式碼
  const PROBLEM = "給定一個整數陣列 nums 與目標值 target，回傳兩個數字相加等於 target 的索引。";
  const bh = await hostSocket(await accessToken(B.email), bSession);
  bh.send({ type: "code_problem", text: PROBLEM, language: "python" });
  type C = { source?: string; status?: string; content: { code?: { problem: string; hint: unknown; solutions: Record<string, unknown> } } };
  const hostCode = (await bh.waitFor((m) => m.type === "card" && (m.card as C).source === "code" && (m.card as C).status === "complete", 20_000)).card as C;
  expect(hostCode.content.code!.problem).toContain("target");
  const viewCode = (await vs.waitFor((m) => m.type === "card" && (m.card as C).source === "code" && (m.card as C).status === "complete", 20_000)).card as C;
  expect(viewCode.content.code!.problem).toBe("");
  expect(viewCode.content.code!.solutions).toEqual({});
  expect(viewCode.content.code!.hint).toBeTruthy();
  expect(JSON.stringify(vs.messages)).not.toContain(PROBLEM);
  expect((viewCode as unknown as { question: string }).question).toBe("程式題");
  // 之後才連上的手機，快照裡的卡也一樣過濾
  const vs2 = await viewerSocket(bClaim.viewerToken);
  const snapCode = ((vs2.messages.find((m) => m.type === "ready")!.cards as C[]) ?? []).find((c) => c.source === "code")!;
  expect(snapCode.content.code!.problem).toBe("");
  expect(JSON.stringify(vs2.messages)).not.toContain(PROBLEM);
  vs2.close();
  bh.close();
  vs.close();
  await pa.goto(`/app/jobs/${aJob}`);
  await ctxA.close();
});
