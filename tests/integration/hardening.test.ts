// 交叉審查後的加固：直接對本機 Supabase 驗證。
// - 沒有完成邀請碼註冊的登入者不能寫入任何資料或上傳檔案
// - 職缺只能由伺服器建立與刪除；場次只能由伺服器刪除；錄音只能由伺服器上傳與刪除；擬答全文使用者不能直接讀
// - 用量帳本：刪除場次不會讓 7 天場次數、每日分鐘或當月花費歸零
// - 計時、用量累加、開場都是原子操作；報告同一場只產生一次；免費方案的完整報告次數
// - 頻率限制與邀請碼兌換次數上限
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { randomBytes } from "node:crypto";

config({ path: ".env.local", quiet: true });

const { decideSession } = await import("../../src/server/plans");
const { addSessionUsage, endSession, recordUsageEvent, saveSessionUsage, startSession, tickSession } = await import("../../src/server/sessions");
const { generateReport } = await import("../../src/server/report");
const { prepGuard, PREP_LIMIT_PER_HOUR } = await import("../../src/server/prep-guard");
const { AIUnavailableError, setAIForTests } = await import("../../src/core/ai");
const { analyzeJob, generateBank } = await import("../../src/server/prep");
const { FakeAI } = await import("../../src/core/ai/fake");

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

type U = { id: string; db: SupabaseClient };
const made: string[] = [];

async function login(tag: string, member: boolean): Promise<U> {
  const email = `hard-${tag}-${Date.now()}-${randomBytes(3).toString("hex")}@example.test`;
  const password = randomBytes(18).toString("base64url");
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  made.push(created.user!.id);
  const db = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: e2 } = await db.auth.signInWithPassword({ email, password });
  if (e2) throw e2;
  if (member) {
    const code = `HARD${randomBytes(4).toString("hex").toUpperCase()}`;
    await admin.from("invite_codes").insert({ code, max_uses: 1, note: "hardening test" });
    expect((await db.rpc("redeem_invite", { p_code: code })).data).toBe("ok");
  }
  return { id: created.user!.id, db };
}

async function makeJob(userId: string) {
  const { data: resume } = await admin.from("resumes").insert({ user_id: userId, text: "王小明，行銷專員，2020–2024 任職於晨光行銷股份有限公司，負責 30 場活動。" }).select("id").single();
  const { data: job } = await admin.from("jobs").insert({ user_id: userId, company: "晨光行銷股份有限公司", title: "行銷專員", category: "marketing_sales", resume_id: resume!.id }).select("id").single();
  return job!.id as string;
}

let M: U; // 會員
let N: U; // 登入但沒有邀請碼
let job: string;

beforeAll(async () => {
  [M, N] = await Promise.all([login("member", true), login("nonmember", false)]);
  job = await makeJob(M.id);
});

afterAll(async () => {
  for (const id of made) {
    await admin.from("session_ledger").delete().eq("user_id", id);
    await admin.from("spend_events").delete().eq("user_id", id);
    await admin.storage.from("recordings").remove([`${id}/own.webm`]);
    await admin.storage.from("resumes").remove([`${id}/r.txt`]);
    await admin.auth.admin.deleteUser(id);
  }
  await admin.from("rate_limits").delete().like("key", "test:%");
  for (const id of made) await admin.from("rate_limits").delete().eq("key", `prep:${id}`);
});

describe("沒有完成邀請碼註冊的登入者", () => {
  it("不能寫入履歷、職缺、題目，也不能上傳檔案", async () => {
    expect((await N.db.from("resumes").insert({ text: "x" })).error).not.toBeNull();
    expect((await N.db.from("jobs").insert({ company: "x", title: "x", category: "tech" })).error).not.toBeNull();
    expect((await N.db.storage.from("resumes").upload(`${N.id}/r.txt`, Buffer.from("x"))).error).not.toBeNull();
    expect((await N.db.storage.from("recordings").upload(`${N.id}/own.webm`, Buffer.from("x"))).error).not.toBeNull();
    expect((await N.db.from("waitlist").insert({ plan_id: "monthly" })).error).not.toBeNull();
  });
});

describe("會員：只有伺服器能做的事", () => {
  it("不能直接新增或刪除職缺、刪除場次", async () => {
    expect((await M.db.from("jobs").insert({ company: "x", title: "x", category: "tech" })).error).not.toBeNull();
    await M.db.from("jobs").delete().eq("id", job);
    expect((await admin.from("jobs").select("id").eq("id", job)).data).toHaveLength(1);
    const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "mock", status: "ended" }).select("id").single();
    await M.db.from("sessions").delete().eq("id", s!.id);
    expect((await admin.from("sessions").select("id").eq("id", s!.id)).data).toHaveLength(1);
    // 自己的資料仍然看得到、改得到
    expect((await M.db.from("jobs").select("id").eq("id", job)).data).toHaveLength(1);
    expect((await M.db.from("jobs").update({ notes: "自己改" }).eq("id", job).select("id")).data).toHaveLength(1);
    await admin.from("sessions").delete().eq("id", s!.id);
  });

  it("錄音只能由伺服器上傳與刪除；自己的履歷可以上傳", async () => {
    expect((await M.db.storage.from("recordings").upload(`${M.id}/own.webm`, Buffer.from("x"), { contentType: "audio/webm" })).error).not.toBeNull();
    expect((await admin.storage.from("recordings").upload(`${M.id}/own.webm`, Buffer.from("server"), { contentType: "audio/webm" })).error).toBeNull();
    await M.db.storage.from("recordings").remove([`${M.id}/own.webm`]);
    expect((await admin.storage.from("recordings").download(`${M.id}/own.webm`)).error).toBeNull();
    // 自己的錄音可以讀
    expect((await M.db.storage.from("recordings").download(`${M.id}/own.webm`)).error).toBeNull();
    expect((await M.db.storage.from("resumes").upload(`${M.id}/r.txt`, Buffer.from("x"), { contentType: "text/plain" })).error).toBeNull();
  });

  it("擬答全文不能直接讀（免費方案只顯示前幾題由伺服器決定），其他欄位可以", async () => {
    const { data: q } = await admin.from("questions").insert({ user_id: M.id, job_id: job, category: "intro", text: "請自我介紹", draft: "只有伺服器看得到的擬答" }).select("id").single();
    expect((await M.db.from("questions").select("draft").eq("id", q!.id)).error).not.toBeNull();
    expect((await M.db.from("questions").select("*").eq("id", q!.id)).error).not.toBeNull();
    const ok = await M.db.from("questions").select("id,text,status").eq("id", q!.id);
    expect(ok.error).toBeNull();
    expect(ok.data).toHaveLength(1);
    // 可以改自己的擬答（編輯、定稿）
    expect((await M.db.from("questions").update({ draft: "自己寫的", status: "finalized" }).eq("id", q!.id).select("id")).data).toHaveLength(1);
  });

  it("不能自己把即時協助使用規範標成已同意", async () => {
    expect((await M.db.from("profiles").update({ live_rules_accepted_at: new Date().toISOString() }).eq("id", M.id)).error).not.toBeNull();
    expect((await admin.from("profiles").select("live_rules_accepted_at").eq("id", M.id).single()).data!.live_rules_accepted_at).toBeNull();
  });
});

describe("用量帳本", () => {
  it("刪除場次後，7 天模擬場次數、當月花費都不會歸零", async () => {
    await admin.from("profiles").update({ plan_id: "free", plan_expires_at: null }).eq("id", M.id);
    const spend0 = Number((await admin.rpc("month_spend_usd", { p_at: new Date().toISOString() })).data);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "mock", status: "ended", billable_seconds: 300 }).select("id").single();
      // 花費經由伺服器累加用量入帳（每次 1000 輸入＋100 輸出 token，約 0.00015 美元）
      await addSessionUsage(admin, s!.id, { llm: [{ model: "claude-haiku-5-5", inputTokens: 1000, outputTokens: 100 }] });
      ids.push(s!.id);
    }
    const before = await decideSession(admin, M.id, "mock");
    expect(before.ok).toBe(false);
    if (!before.ok) expect(before.reason).toBe("mock_weekly");
    await admin.from("sessions").delete().in("id", ids);
    const after = await decideSession(admin, M.id, "mock");
    expect(after.ok).toBe(false);
    if (!after.ok) expect(after.reason).toBe("mock_weekly");
    const spend1 = Number((await admin.rpc("month_spend_usd", { p_at: new Date().toISOString() })).data);
    expect(spend1 - spend0).toBeCloseTo(2 * 0.00015, 6);
    const { data: led } = await admin.from("session_ledger").select("billable_seconds,deleted_at").in("session_id", ids);
    expect(led).toHaveLength(2);
    for (const r of led!) {
      expect(r.billable_seconds).toBe(300);
      expect(r.deleted_at).not.toBeNull();
    }
    // 帳本與花費紀錄使用者碰不到
    expect((await M.db.from("session_ledger").select("*")).data ?? []).toEqual([]);
    expect((await M.db.from("spend_events").select("*")).data ?? []).toEqual([]);
    await admin.from("profiles").update({ plan_id: "trial" }).eq("id", M.id);
  });
});

describe("原子操作", () => {
  it("同時累加用量不會互相覆蓋；計時只加在進行中的場次", async () => {
    const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "live" }).select("id").single();
    await Promise.all(Array.from({ length: 20 }, () => addSessionUsage(admin, s!.id, { stt: [{ provider: "fake", seconds: 1 }], llm: [{ model: "claude-haiku-5-5", inputTokens: 1000, outputTokens: 100 }] })));
    const { data: u } = await admin.from("sessions").select("usage,est_cost_usd").eq("id", s!.id).single();
    expect(u!.usage.llm).toHaveLength(20);
    expect(u!.usage.stt).toHaveLength(20);
    expect(Number(u!.est_cost_usd)).toBeCloseTo(20 * ((1000 * 0.1 + 100 * 0.5) / 1_000_000), 6);
    await Promise.all(Array.from({ length: 10 }, () => tickSession(admin, s!.id, 3)));
    expect((await admin.from("sessions").select("billable_seconds").eq("id", s!.id).single()).data!.billable_seconds).toBe(30);
    await endSession(admin, s!.id, 0);
    expect(await tickSession(admin, s!.id, 99)).toBe("ended");
    expect((await admin.from("sessions").select("billable_seconds").eq("id", s!.id).single()).data!.billable_seconds).toBe(30);
  });

  it("同時開兩場同類型場次：只有一場成立；依序開場時舊的一場被結算", async () => {
    const [a, b] = await Promise.all([startSession(admin, { userId: M.id, jobId: job, kind: "live" }), startSession(admin, { userId: M.id, jobId: job, kind: "live" })]);
    const oks = [a, b].filter((r) => r.ok);
    expect(oks.length).toBeGreaterThanOrEqual(1);
    for (const r of [a, b]) if (!r.ok) expect(r.reason).toBe("already_active");
    const { data: act } = await admin.from("sessions").select("id").eq("user_id", M.id).eq("kind", "live").eq("status", "active");
    expect(act).toHaveLength(1);
    const c = await startSession(admin, { userId: M.id, jobId: job, kind: "live" });
    expect(c.ok).toBe(true);
    if (c.ok) expect(c.endedPrevious).toEqual([act![0].id]);
    expect((await admin.from("sessions").select("status").eq("id", act![0].id).single()).data!.status).toBe("ended");
    if (c.ok) await endSession(admin, c.sessionId, 0);
  });

  it("場次設定太大會被拒絕", async () => {
    const r = await startSession(admin, { userId: M.id, jobId: job, kind: "mock", config: { junk: "x".repeat(5000) } });
    expect(r.ok).toBe(false);
  });

  it("進行中就上傳的錄音：保存期限在場次結束時改從結束時間起算", async () => {
    const { data: s } = await admin
      .from("sessions")
      .insert({ user_id: M.id, job_id: job, kind: "mock", recording_path: `${M.id}/x.webm`, recording_expires_at: new Date(Date.now() + 86400_000).toISOString() })
      .select("id")
      .single();
    await endSession(admin, s!.id, 0);
    const { data: e } = await admin.from("sessions").select("ended_at,recording_expires_at").eq("id", s!.id).single();
    expect(new Date(e!.recording_expires_at).getTime() - new Date(e!.ended_at).getTime()).toBe(30 * 86400_000);
  });
});

describe("職缺數上限（資料庫觸發器）", () => {
  it("免費方案超過上限就不能再建立；同時建立多個也不會超過", async () => {
    const X = await login("jobs", true);
    await admin.from("profiles").update({ plan_id: "free", plan_expires_at: null }).eq("id", X.id);
    const { data: plan } = await admin.from("plan_configs").select("max_jobs").eq("id", "free").single();
    const max = plan!.max_jobs as number;
    expect(max).toBeGreaterThan(0);
    const results = await Promise.all(
      Array.from({ length: max + 3 }, (_, i) => admin.from("jobs").insert({ user_id: X.id, company: `測試公司${i}`, title: "專員", category: "marketing_sales" })),
    );
    expect(results.filter((r) => !r.error)).toHaveLength(max);
    for (const r of results.filter((r) => r.error)) expect(r.error!.message).toMatch(/max_jobs/);
    expect((await admin.from("jobs").select("id").eq("user_id", X.id)).data).toHaveLength(max);
    // 換成不限職缺數的方案就可以再建立
    await admin.from("profiles").update({ plan_id: "trial" }).eq("id", X.id);
    const { data: trial } = await admin.from("plan_configs").select("max_jobs").eq("id", "trial").single();
    if (trial!.max_jobs == null || trial!.max_jobs > max) expect((await admin.from("jobs").insert({ user_id: X.id, company: "再一家", title: "專員", category: "marketing_sales" })).error).toBeNull();
    // 沒有完成註冊的人不能被建立職缺
    expect((await admin.from("jobs").insert({ user_id: N.id, company: "x", title: "x", category: "tech" })).error!.message).toMatch(/not a member/);
  });
});

describe("結算", () => {
  const profileUsage = async () => (await admin.from("profiles").select("live_seconds_used,overage_seconds").eq("id", M.id).single()).data!;

  it("結束時超出開場剩餘額度的部分記為欠額；之後才補到的秒數也一併更新欠額", async () => {
    const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "live", state: { remaining_at_start: 10 } }).select("id").single();
    const p0 = await profileUsage();
    await tickSession(admin, s!.id, 25);
    await endSession(admin, s!.id, 0);
    const e1 = (await admin.from("sessions").select("billable_seconds,overage_seconds").eq("id", s!.id).single()).data!;
    expect(e1).toEqual({ billable_seconds: 25, overage_seconds: 15 });
    const p1 = await profileUsage();
    expect(p1.live_seconds_used - p0.live_seconds_used).toBe(25);
    expect(p1.overage_seconds - p0.overage_seconds).toBe(15);
    expect((await admin.rpc("settle_late_seconds", { p_id: s!.id, p_seconds: 5 })).error).toBeNull();
    const e2 = (await admin.from("sessions").select("billable_seconds,overage_seconds").eq("id", s!.id).single()).data!;
    expect(e2).toEqual({ billable_seconds: 30, overage_seconds: 20 });
    const p2 = await profileUsage();
    expect(p2.live_seconds_used - p0.live_seconds_used).toBe(30);
    expect(p2.overage_seconds - p0.overage_seconds).toBe(20);
  });

  it("場次被刪除後才結算到的秒數與用量：記到帳本、額度與當月花費", async () => {
    const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "live" }).select("id").single();
    await tickSession(admin, s!.id, 10);
    await endSession(admin, s!.id, 0);
    await admin.from("sessions").delete().eq("id", s!.id);
    const p0 = await profileUsage();
    const spend0 = Number((await admin.rpc("month_spend_usd", { p_at: new Date().toISOString() })).data);
    expect((await admin.rpc("settle_late_seconds", { p_id: s!.id, p_seconds: 7 })).error).toBeNull();
    await addSessionUsage(admin, s!.id, { llm: [{ model: "claude-haiku-5-5", inputTokens: 1000, outputTokens: 100 }] });
    const led = (await admin.from("session_ledger").select("billable_seconds,est_cost_usd").eq("session_id", s!.id).single()).data!;
    expect(led.billable_seconds).toBe(17);
    expect(Number(led.est_cost_usd)).toBeCloseTo(0.00015, 6);
    expect((await profileUsage()).live_seconds_used - p0.live_seconds_used).toBe(7);
    const spend1 = Number((await admin.rpc("month_spend_usd", { p_at: new Date().toISOString() })).data);
    expect(spend1 - spend0).toBeCloseTo(0.00015, 6);
  });

  it("花費依發生的月份計算（台灣時間）", async () => {
    const lastMonth = new Date(Date.now() - 40 * 86400_000).toISOString();
    const before = Number((await admin.rpc("month_spend_usd", { p_at: new Date().toISOString() })).data);
    const beforeLast = Number((await admin.rpc("month_spend_usd", { p_at: lastMonth })).data);
    await admin.from("spend_events").insert({ user_id: M.id, cost_usd: 0.5, created_at: lastMonth });
    expect(Number((await admin.rpc("month_spend_usd", { p_at: new Date().toISOString() })).data)).toBeCloseTo(before, 6);
    expect(Number((await admin.rpc("month_spend_usd", { p_at: lastMonth })).data) - beforeLast).toBeCloseTo(0.5, 6);
  });
});

describe("準備類 AI 功能的頻率限制", () => {
  it(`每人每小時 ${PREP_LIMIT_PER_HOUR} 次，超過就拒絕`, async () => {
    const results: (string | null)[] = [];
    for (let i = 0; i <= PREP_LIMIT_PER_HOUR; i++) results.push(await prepGuard(admin, M.id));
    expect(results.slice(0, PREP_LIMIT_PER_HOUR).every((r) => r === null)).toBe(true);
    expect(results[PREP_LIMIT_PER_HOUR]).toMatch(/太頻繁/);
    await admin.from("rate_limits").delete().eq("key", `prep:${M.id}`);
  });
});

describe("檢討報告", () => {
  async function sessionWithAnswer() {
    const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "mock", status: "ended" }).select("id").single();
    await admin.from("transcript_segments").insert([
      { session_id: s!.id, user_id: M.id, seq: 1, speaker: "other", text: "請談談你辦過的活動。" },
      { session_id: s!.id, user_id: M.id, seq: 2, speaker: "self", text: "我在晨光行銷負責 30 場活動，從企劃到執行都由我主導。" },
    ]);
    return s!.id as string;
  }

  it("同一場同時要求產生多次報告：只呼叫一次模型", async () => {
    const id = await sessionWithAnswer();
    await Promise.all([generateReport(admin, id), generateReport(admin, id), generateReport(admin, id)]);
    const { data } = await admin.from("sessions").select("report_status,usage").eq("id", id).single();
    expect(data!.report_status).toBe("ready");
    expect(data!.usage.llm).toHaveLength(1);
    // 已完成的報告再呼叫也不會重做
    await generateReport(admin, id);
    expect((await admin.from("sessions").select("usage").eq("id", id).single()).data!.usage.llm).toHaveLength(1);
  });

  it("免費方案只有 1 份完整報告：之後的報告沒有評分、不呼叫模型；換方案後重新計算", async () => {
    await admin.from("profiles").update({ plan_id: "free", plan_expires_at: null, full_reports_used: 0 }).eq("id", M.id);
    const first = await sessionWithAnswer();
    await generateReport(admin, first);
    const r1 = (await admin.from("sessions").select("report,usage").eq("id", first).single()).data!;
    expect(r1.report.ai).not.toBeNull();
    expect(r1.report.limited).toBe(false);
    const second = await sessionWithAnswer();
    await generateReport(admin, second);
    const r2 = (await admin.from("sessions").select("report,usage").eq("id", second).single()).data!;
    expect(r2.report.ai).toBeNull();
    expect(r2.report.limited).toBe(true);
    expect(r2.report.stats).toBeTruthy();
    expect(r2.usage.llm ?? []).toHaveLength(0);
    // 刪掉第一場也不會讓次數歸零
    await admin.from("sessions").delete().eq("id", first);
    expect((await admin.from("profiles").select("full_reports_used").eq("id", M.id).single()).data!.full_reports_used).toBe(1);
    await admin.from("profiles").update({ plan_id: "trial", full_reports_used: 0 }).eq("id", M.id);
  });

  it("免費方案：模型失敗時退回完整報告次數，重試仍能產生完整報告", async () => {
    await admin.from("profiles").update({ plan_id: "free", plan_expires_at: null, full_reports_used: 0 }).eq("id", M.id);
    const id = await sessionWithAnswer();
    class Failing extends FakeAI {
      async report(): Promise<never> {
        throw new AIUnavailableError("模型暫時無法使用", [{ model: "claude-sonnet-5-5", inputTokens: 1_000_000, outputTokens: 0 }]);
      }
    }
    setAIForTests(new Failing());
    try {
      await generateReport(admin, id);
    } finally {
      setAIForTests(null);
    }
    const failed = (await admin.from("sessions").select("report_status,est_cost_usd").eq("id", id).single()).data!;
    expect(failed.report_status).toBe("error");
    expect(Number(failed.est_cost_usd)).toBeCloseTo(2, 5); // 失敗的呼叫也計入花費
    expect((await admin.from("profiles").select("full_reports_used").eq("id", M.id).single()).data!.full_reports_used).toBe(0);
    await generateReport(admin, id);
    const r = (await admin.from("sessions").select("report,report_status").eq("id", id).single()).data!;
    expect(r.report_status).toBe("ready");
    expect(r.report.ai).not.toBeNull();
    expect((await admin.from("profiles").select("full_reports_used").eq("id", M.id).single()).data!.full_reports_used).toBe(1);
    await admin.from("profiles").update({ plan_id: "trial", full_reports_used: 0 }).eq("id", M.id);
  });
});

describe("記帳重試", () => {
  const llm = [{ model: "claude-sonnet-5-5", inputTokens: 1000, outputTokens: 0 }];
  type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ error: unknown }>;

  it("資料庫已入帳但回應遺失：重送不會重複；一般失敗會重試到成功", async () => {
    const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "mock", status: "ended" }).select("id").single();
    let calls = 0;
    const flaky = { rpc: (async (name, args) => {
      calls++;
      if (calls === 1) return { error: { message: "連線失敗" } }; // 沒寫入
      const r = await admin.rpc(name, args);
      return calls === 2 ? { error: { message: "回應遺失" } } : r; // 第二次其實已寫入
    }) as Rpc } as unknown as SupabaseClient;
    await addSessionUsage(flaky, s!.id, { llm });
    expect(calls).toBe(3);
    const row = (await admin.from("sessions").select("usage,est_cost_usd").eq("id", s!.id).single()).data!;
    expect(row.usage.llm).toHaveLength(1);
    expect(Number(row.est_cost_usd)).toBeCloseTo(0.002, 6);
  });

  it("一直寫不進去：不丟錯，留下可以補帳的數字", async () => {
    const down = { rpc: async () => ({ error: { message: "資料庫停機" } }) } as unknown as SupabaseClient;
    const { data: s } = await admin.from("sessions").insert({ user_id: M.id, job_id: job, kind: "mock", status: "ended" }).select("id").single();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await saveSessionUsage(down, s!.id, { llm });
    expect(String(spy.mock.calls[0])).toContain('"inputTokens":1000');
    spy.mockRestore();
    const { data: ev } = await admin.from("error_events").select("message").eq("session_id", s!.id);
    expect(ev![0].message).toContain('"inputTokens":1000');
  });

  it("場次以外的用量：寫得進資料庫，且使用者讀不到批次表", async () => {
    await recordUsageEvent(admin, M.id, "test-event", llm);
    const { data } = await admin.from("usage_events").select("batch_id,est_cost_usd").eq("user_id", M.id).eq("kind", "test-event");
    expect(data).toHaveLength(1);
    expect(data![0].batch_id).toBeTruthy();
    expect((await M.db.from("usage_batches").select("*")).data ?? []).toEqual([]);
  });
});

describe("準備流程的用量", () => {
  const u = (inputTokens: number) => [{ model: "claude-sonnet-5-5", inputTokens, outputTokens: 0 }];

  it("中途失敗時，前面成功的與失敗的那次都留下用量", async () => {
    class Failing extends FakeAI {
      async parseJd(...a: Parameters<InstanceType<typeof FakeAI>["parseJd"]>) {
        return { ...(await super.parseJd(...a)), usage: u(10) };
      }
      async parseResume(...a: Parameters<InstanceType<typeof FakeAI>["parseResume"]>) {
        return { ...(await super.parseResume(...a)), usage: u(20) };
      }
      async analyzeFit(): Promise<never> {
        throw new AIUnavailableError("壞了", u(30));
      }
      async generateBank(): Promise<never> {
        throw new AIUnavailableError("壞了", u(40));
      }
    }
    const id = await makeJob(M.id);
    setAIForTests(new Failing());
    try {
      const prep: ReturnType<typeof u> = [];
      await expect(analyzeJob(admin, id, M.id, prep)).rejects.toThrow("壞了");
      expect(prep.map((x) => x.inputTokens)).toEqual([10, 20, 30]);
      const bank: ReturnType<typeof u> = [];
      await expect(generateBank(admin, id, M.id, bank)).rejects.toThrow("壞了");
      expect(bank.map((x) => x.inputTokens)).toEqual([10, 40]); // 履歷已解析過；職缺尚未解析，當場補做也要計入
    } finally {
      setAIForTests(null);
      await admin.from("jobs").delete().eq("id", id);
    }
  });
});

describe("頻率限制", () => {
  it("rate_hit：視窗內超過上限就拒絕，使用者不能直接呼叫", async () => {
    const key = `test:${randomBytes(4).toString("hex")}`;
    const hits: boolean[] = [];
    for (let i = 0; i < 4; i++) hits.push((await admin.rpc("rate_hit", { p_key: key, p_limit: 3, p_window_sec: 60 })).data as boolean);
    expect(hits).toEqual([true, true, true, false]);
    expect((await M.db.rpc("rate_hit", { p_key: key, p_limit: 999, p_window_sec: 1 })).error).not.toBeNull();
    expect((await M.db.rpc("tick_session", { p_id: job, p_seconds: 1 })).error).not.toBeNull();
    expect((await M.db.rpc("settle_late_seconds", { p_id: job, p_seconds: 1 })).error).not.toBeNull();
  });

  it("邀請碼：同一人 10 分鐘內最多試 10 次", async () => {
    const X = await login("guess", false);
    const results: string[] = [];
    for (let i = 0; i < 11; i++) results.push((await X.db.rpc("redeem_invite", { p_code: `WRONG${i}` })).data as string);
    expect(results.slice(0, 10).every((r) => r === "invalid_code")).toBe(true);
    expect(results[10]).toBe("too_many");
    await admin.from("rate_limits").delete().eq("key", `invite:${X.id}`);
  });
});
