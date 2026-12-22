// 完成條件 9：資料隔離。直接以兩個真實登入的使用者（本機 Supabase）呼叫資料庫與儲存桶，
// 確認 A 無法讀取、修改、刪除 B 的任何資料列與檔案；伺服器專用的資料表一般使用者碰不到；所有資料表都啟用列級安全性。
// 需要本機 Supabase 正在執行（npm run sb -- start）。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

config({ path: ".env.local", quiet: true });

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

type U = { id: string; email: string; db: SupabaseClient };

async function makeUser(tag: string): Promise<U> {
  const email = `rls-${tag}-${Date.now()}-${randomBytes(3).toString("hex")}@example.test`;
  const password = randomBytes(18).toString("base64url"); // 測試用一次性密碼，不保存
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: e2 } = await db.auth.signInWithPassword({ email, password });
  if (e2) throw e2;
  const code = `RLS${randomBytes(4).toString("hex").toUpperCase()}`;
  await admin.from("invite_codes").insert({ code, max_uses: 1, note: "rls test" });
  const { data: r } = await db.rpc("redeem_invite", { p_code: code });
  expect(r).toBe("ok");
  return { id: created.user!.id, email, db };
}

let A: U;
let B: U;
const b: Record<string, string> = {};

beforeAll(async () => {
  [A, B] = await Promise.all([makeUser("a"), makeUser("b")]);
  // B 的資料：以 B 自己的權限建立可由使用者建立的資料，場次相關的由伺服器建立
  const resumePath = `${B.id}/resume-b.txt`;
  expect((await B.db.storage.from("resumes").upload(resumePath, Buffer.from("B 的履歷"), { contentType: "text/plain" })).error).toBeNull();
  const { data: resume } = await B.db.from("resumes").insert({ text: "B 的履歷", file_path: resumePath }).select("id").single();
  // 職缺只由伺服器建立（使用者不能直接新增，方案的職缺數上限才繞不過）
  const { data: job } = await admin.from("jobs").insert({ user_id: B.id, company: "B 公司", title: "B 職稱", category: "tech", resume_id: resume!.id }).select("id").single();
  const { data: q } = await B.db.from("questions").insert({ job_id: job!.id, category: "intro", text: "B 的題目", draft: "B 的擬答" }).select("id").single();
  const { data: v } = await B.db.from("question_variants").insert({ question_id: q!.id, text: "B 的變體" }).select("id").single();
  const { data: s } = await admin.from("sessions").insert({ user_id: B.id, job_id: job!.id, kind: "live" }).select("id").single();
  await admin.from("transcript_segments").insert({ session_id: s!.id, user_id: B.id, seq: 1, speaker: "other", text: "B 的逐字稿" });
  await admin.from("prompt_cards").insert({ session_id: s!.id, user_id: B.id, seq: 1, question: "B 的問題", source: "generated", content: { firstLine: "B" } });
  await admin.from("session_metrics").insert({ session_id: s!.id, user_id: B.id, name: "card_first_ms", value: 100 });
  await admin.from("error_events").insert({ session_id: s!.id, user_id: B.id, source: "test", message: "B 的錯誤" });
  await admin.from("pairing_codes").insert({ code: String(100000 + Math.floor(Math.random() * 899999)), session_id: s!.id, user_id: B.id, expires_at: new Date(Date.now() + 60_000).toISOString() });
  await admin.from("desktop_handoffs").insert({ code: randomBytes(16).toString("hex"), user_id: B.id, expires_at: new Date(Date.now() + 60_000).toISOString() });
  await admin.from("usage_events").insert({ user_id: B.id, kind: "rls-test", usage: {}, est_cost_usd: 0 });
  const recPath = `${B.id}/${s!.id}.webm`;
  await admin.storage.from("recordings").upload(recPath, Buffer.from("fake audio"), { contentType: "audio/webm" });
  await admin.from("sessions").update({ recording_path: recPath }).eq("id", s!.id);
  await B.db.from("waitlist").insert({ plan_id: "monthly" });
  Object.assign(b, { resume: resume!.id, job: job!.id, question: q!.id, variant: v!.id, session: s!.id, resumePath, recPath });
});

afterAll(async () => {
  for (const u of [A, B]) if (u) {
    await admin.storage.from("resumes").remove([`${u.id}/resume-b.txt`]);
    await admin.storage.from("recordings").remove([b.recPath]);
    await admin.auth.admin.deleteUser(u.id);
  }
  await admin.from("usage_events").delete().eq("kind", "rls-test");
});

describe("使用者 A 讀不到使用者 B 的資料列", () => {
  const ownTables = ["profiles", "resumes", "jobs", "questions", "question_variants", "sessions", "transcript_segments", "prompt_cards", "session_metrics", "waitlist"];
  it.each(ownTables)("%s：A 只看得到自己的資料", async (t) => {
    const col = t === "profiles" ? "id" : "user_id";
    const { data, error } = await A.db.from(t).select(col);
    expect(error).toBeNull();
    for (const r of data ?? []) expect((r as Record<string, string>)[col]).toBe(A.id);
    const { data: hers } = await A.db.from(t).select(col).eq(col, B.id);
    expect(hers).toEqual([]);
  });

  it("用 B 的資料 id 直接查也查不到", async () => {
    expect((await A.db.from("jobs").select("*").eq("id", b.job)).data).toEqual([]);
    expect((await A.db.from("questions").select("id,text").eq("job_id", b.job)).data).toEqual([]);
    expect((await A.db.from("sessions").select("*").eq("id", b.session)).data).toEqual([]);
    expect((await A.db.from("transcript_segments").select("*").eq("session_id", b.session)).data).toEqual([]);
    expect((await A.db.from("prompt_cards").select("*").eq("session_id", b.session)).data).toEqual([]);
    expect((await A.db.from("resumes").select("*").eq("id", b.resume)).data).toEqual([]);
  });

  it("向量比對函式也受列級安全性限制", async () => {
    const { data, error } = await A.db.rpc("match_questions", { p_job_id: b.job, p_embedding: Array(256).fill(0.01), p_limit: 5 });
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("未登入的人什麼都讀不到", async () => {
    const anon = createClient(URL, ANON, { auth: { persistSession: false } });
    for (const t of ["profiles", "jobs", "questions", "sessions", "transcript_segments", "waitlist", "plan_configs"]) {
      const { data } = await anon.from(t).select("*").limit(1);
      expect(data ?? []).toEqual([]);
    }
  });
});

describe("使用者 A 改不了、刪不了 B 的資料", () => {
  it("更新 B 的資料不會生效", async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ["jobs", { title: "被 A 改掉" }, b.job],
      ["questions", { draft: "被 A 改掉" }, b.question],
      ["resumes", { text: "被 A 改掉" }, b.resume],
      ["profiles", { display_name: "被 A 改掉" }, B.id],
    ];
    for (const [t, patch, id] of cases) {
      const { data } = await A.db.from(t).update(patch).eq("id", id).select("id");
      expect(data ?? []).toEqual([]);
    }
    expect((await admin.from("jobs").select("title").eq("id", b.job).single()).data!.title).toBe("B 職稱");
    expect((await admin.from("questions").select("draft").eq("id", b.question).single()).data!.draft).toBe("B 的擬答");
  });

  it("刪除 B 的資料不會生效", async () => {
    for (const [t, id] of [["jobs", b.job], ["questions", b.question], ["question_variants", b.variant], ["resumes", b.resume], ["sessions", b.session]] as const) {
      await A.db.from(t).delete().eq("id", id);
      expect((await admin.from(t).select("id").eq("id", id)).data).toHaveLength(1);
    }
    await A.db.from("transcript_segments").delete().eq("session_id", b.session);
    expect((await admin.from("transcript_segments").select("id").eq("session_id", b.session)).data).toHaveLength(1);
  });

  it("不能以 B 的身分新增資料，也不能把資料掛到 B 的職缺或履歷上", async () => {
    expect((await A.db.from("jobs").insert({ user_id: B.id, company: "x", title: "x", category: "tech" })).error).not.toBeNull();
    expect((await A.db.from("questions").insert({ job_id: b.job, category: "intro", text: "x" })).error).not.toBeNull();
    expect((await A.db.from("question_variants").insert({ question_id: b.question, text: "x" })).error).not.toBeNull();
    expect((await A.db.from("jobs").insert({ company: "x", title: "x", category: "tech", resume_id: b.resume })).error).not.toBeNull();
    expect((await A.db.from("waitlist").insert({ user_id: B.id, plan_id: "sprint14" })).error).not.toBeNull();
  });
});

describe("方案、額度、場次只由伺服器寫入（前端繞不過去）", () => {
  it("不能改自己的方案、到期日、用量與額度", async () => {
    for (const patch of [{ plan_id: "monthly" }, { plan_expires_at: null }, { live_seconds_used: 0 }, { live_bonus_minutes: 999 }, { mock_bonus_minutes: 999 }, { overage_seconds: 0 }, { email: "x@example.test" }]) {
      const { error } = await A.db.from("profiles").update(patch).eq("id", A.id);
      expect(error, JSON.stringify(patch)).not.toBeNull();
    }
    expect((await admin.from("profiles").select("plan_id").eq("id", A.id).single()).data!.plan_id).toBe("trial");
    // 只能改顯示名稱、職務類別與偏好設定
    expect((await A.db.from("profiles").update({ display_name: "A" }).eq("id", A.id)).error).toBeNull();
  });

  it("不能自己開場次、改場次的計費秒數或報告", async () => {
    const { data: job } = await admin.from("jobs").insert({ user_id: A.id, company: "A", title: "A", category: "tech" }).select("id").single();
    expect((await A.db.from("sessions").insert({ user_id: A.id, job_id: job!.id, kind: "live" })).error).not.toBeNull();
    const { data: s } = await admin.from("sessions").insert({ user_id: A.id, job_id: job!.id, kind: "live" }).select("id").single();
    const { data: upd } = await A.db.from("sessions").update({ billable_seconds: 0, status: "ended" }).eq("id", s!.id).select("id");
    expect(upd ?? []).toEqual([]);
    expect((await A.db.from("transcript_segments").insert({ session_id: s!.id, user_id: A.id, seq: 1, speaker: "other", text: "x" })).error).not.toBeNull();
    expect((await A.db.from("session_metrics").insert({ session_id: s!.id, user_id: A.id, name: "card_first_ms", value: 1 })).error).not.toBeNull();
  });

  it("伺服器專用的函式與資料表一般使用者碰不到", async () => {
    expect((await A.db.rpc("add_usage", { p_user: A.id, p_kind: "live", p_seconds: -9999, p_overage: 0 })).error).not.toBeNull();
    expect((await A.db.rpc("month_spend_usd", {})).error).not.toBeNull();
    for (const t of ["invite_codes", "invite_redemptions", "error_events", "pairing_codes", "desktop_handoffs", "usage_events"]) {
      const { data } = await A.db.from(t).select("*").limit(5);
      expect(data ?? [], t).toEqual([]);
    }
    expect((await A.db.from("invite_codes").insert({ code: "HACKED01", max_uses: 99 })).error).not.toBeNull();
    expect((await A.db.from("pairing_codes").insert({ code: "123456", session_id: b.session, user_id: A.id, expires_at: new Date().toISOString() })).error).not.toBeNull();
    const { data: st } = await A.db.from("app_settings").update({ monthly_cap_twd: 999999 }).eq("id", 1).select("id");
    expect(st ?? []).toEqual([]);
    const { data: pc } = await A.db.from("plan_configs").update({ live_minutes: 99999 }).eq("id", "trial").select("id");
    expect(pc ?? []).toEqual([]);
    expect((await admin.from("plan_configs").select("live_minutes").eq("id", "trial").single()).data!.live_minutes).toBe(30);
  });
});

describe("檔案：A 讀不到、改不了、刪不了 B 的履歷與錄音", () => {
  it.each([
    ["resumes", () => b.resumePath],
    ["recordings", () => b.recPath],
  ])("%s 儲存桶", async (bucket, path) => {
    const p = path();
    expect((await A.db.storage.from(bucket).download(p)).error).not.toBeNull();
    expect((await A.db.storage.from(bucket).createSignedUrl(p, 60)).error).not.toBeNull();
    expect((await A.db.storage.from(bucket).list(B.id)).data ?? []).toEqual([]);
    expect((await A.db.storage.from(bucket).upload(p, Buffer.from("A 覆蓋"), { upsert: true })).error).not.toBeNull();
    expect((await A.db.storage.from(bucket).upload(`${B.id}/new.txt`, Buffer.from("A 放進 B 的資料夾"))).error).not.toBeNull();
    await A.db.storage.from(bucket).remove([p]);
    const still = await admin.storage.from(bucket).download(p);
    expect(still.error).toBeNull();
    expect(Buffer.from(await still.data!.arrayBuffer()).toString()).not.toBe("A 覆蓋");
  });

  it("B 自己可以讀自己的檔案（確認上面的拒絕不是因為檔案不存在）", async () => {
    expect((await B.db.storage.from("resumes").download(b.resumePath)).error).toBeNull();
    expect((await B.db.storage.from("recordings").download(b.recPath)).error).toBeNull();
  });
});

describe("所有資料表都啟用列級安全性", () => {
  it("public 與 storage 的每一張表 rowsecurity = true", () => {
    const sql = "select schemaname||'.'||tablename||'='||rowsecurity from pg_tables where schemaname in ('public','storage') order by 1";
    const out = execFileSync("psql", [process.env.SUPABASE_DB_URL!, "-At", "-c", sql], { encoding: "utf8" }).trim().split("\n");
    const pub = out.filter((l) => l.startsWith("public."));
    expect(pub.length).toBeGreaterThanOrEqual(18);
    expect(out.filter((l) => l.endsWith("=false") && (l.startsWith("public.") || l.startsWith("storage.objects")))).toEqual([]);
  });
});
