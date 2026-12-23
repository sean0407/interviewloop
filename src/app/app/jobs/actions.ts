"use server";
import { sayError } from "@/core/say-error";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { analyzeJob, extractResumeText, generateBank, MAX_RESUME_BYTES, parseResumeText, refreshQuestionEmbedding } from "@/server/prep";
import { loadPlans } from "@/server/plans";
import { canCreateJob } from "@/core/quota";
import { endSession, recordUsageEvent } from "@/server/sessions";
import { embed, toPgVector } from "@/core/embed";
import type { LlmUsage } from "@/core/pricing";
import { prepGuard } from "@/server/prep-guard";

const JobInput = z.object({
  company: z.string().trim().min(1, "請填公司").max(100, "公司名稱太長，請縮到 100 字以內。"),
  title: z.string().trim().min(1, "請填職稱").max(100, "職稱太長，請縮到 100 字以內。"),
  category: z.enum(["tech", "marketing_sales", "finance_legal", "graduate"], "請選職務類別"),
  language: z.enum(["zh", "en"], "請選面試語言"),
  jd_text: z.string().trim().min(10, "請貼上職缺描述").max(20000, "職缺描述太長，請縮到 20,000 字以內。"),
  interview_date: z.string().optional(),
  notes: z.string().max(500, "備註太長，請縮到 500 字以內。").optional(),
});

const NOT_DELETED = "沒有刪除成功，請再試一次。";

/** 執行準備流程；不論成功、失敗或轉頁，已經花掉的模型用量都會記下來 */
async function withUsage<T>(userId: string, kind: "prep" | "bank", run: (usage: LlmUsage[]) => Promise<T>): Promise<T> {
  const usage: LlmUsage[] = [];
  try {
    return await run(usage);
  } finally {
    await recordUsageEvent(adminClient(), userId, kind, usage);
  }
}

type Created = { error: string | null; jobId?: string };
/** 成功時回傳編號，由畫面清掉草稿再轉頁：草稿只在確定建立好之後才清 */
export async function createJob(_prev: Created, form: FormData): Promise<Created> {
  const { user, profile } = await requireProfile();
  return withUsage(user.id, "prep", (usage) => createJobWith(user, profile, form, usage));
}

type Member = Awaited<ReturnType<typeof requireProfile>>;
async function createJobWith(user: Member["user"], profile: Member["profile"], form: FormData, usage: LlmUsage[]): Promise<Created> {
  const supabase = await createClient();
  const parsed = JobInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "有欄位沒填好，請檢查公司、職稱和職缺描述。" };
  const input = parsed.data;

  const plans = await loadPlans(adminClient());
  const { count } = await supabase.from("jobs").select("id", { count: "exact", head: true });
  const can = canCreateJob({ profile, plans, now: new Date(), spend: { monthSpendUsd: 0, capTwd: 1, usdToTwd: 1, warnRatio: 1 }, jobsCount: count ?? 0 });
  if (!can.ok) return { error: `${can.message}` };
  const blocked = await prepGuard(adminClient(), user.id);
  if (blocked) return { error: blocked };

  // 履歷：選既有、上傳檔案、或貼上文字
  let resumeId: string | null = null;
  const mode = String(form.get("resume_mode") ?? "upload");
  try {
    if (mode === "existing") {
      resumeId = String(form.get("resume_id") ?? "") || null;
    } else {
      let text = "";
      let filePath: string | null = null;
      let name = "貼上的履歷";
      if (mode === "upload") {
        const file = form.get("resume_file");
        if (!(file instanceof File) || file.size === 0) return { error: "請選擇履歷檔案" };
        if (file.size > MAX_RESUME_BYTES) return { error: "檔案超過 10 MB 上限，請壓縮後再上傳或改用貼上文字。" };
        const buf = Buffer.from(await file.arrayBuffer());
        text = await extractResumeText(buf, file.name, file.type);
        name = file.name;
        filePath = `${user.id}/${randomUUID()}-${file.name.replace(/[^\w.\-]/g, "_")}`;
        const { error: upErr } = await supabase.storage.from("resumes").upload(filePath, buf, { contentType: file.type || "application/octet-stream" });
        if (upErr) return { error: sayError(upErr, "檔案沒有上傳成功，請再試一次，或改用貼上文字。") };
      } else {
        text = String(form.get("resume_text") ?? "").trim();
      }
      if (text.length < 20) return { error: "履歷內容太短或讀不到文字（掃描檔請改用貼上文字）。" };
      const resumeParsed = await parseResumeText(text, usage);
      const { data: r, error } = await supabase.from("resumes").insert({ name, file_path: filePath, text, parsed: resumeParsed }).select("id").single();
      if (error) return { error: sayError(error, "沒有儲存成功，請再試一次。") };
      resumeId = r.id;
    }
  } catch (e) {
    return { error: sayError(e, "履歷沒有讀成功，請再按一次，或改用貼上文字。") };
  }

  // 職缺由伺服器建立（使用者不能直接寫入，方案的職缺數上限才不會被繞過）
  const { data: job, error } = await adminClient()
    .from("jobs")
    .insert({
      user_id: user.id,
      company: input.company,
      title: input.title,
      category: input.category,
      language: input.language,
      jd_text: input.jd_text,
      interview_date: input.interview_date || null,
      notes: input.notes ?? "",
      resume_id: resumeId,
    })
    .select("id")
    .single();
  // 資料庫也會擋超過方案職缺數的建立（同時送出多個請求時）
  if (error) return { error: /max_jobs/.test(error.message) ? "職缺數已達上限，刪掉不用的職缺就能再新增。" : sayError(error, "職缺沒有建立成功，請再按一次。") };
  // 比對失敗時照樣進到職缺頁（那裡可以再按一次比對）；停在表單會讓人重送、多出一個重複的職缺
  await analyzeJob(adminClient(), job.id, user.id, usage).catch(() => undefined);
  revalidatePath("/app");
  return { error: null, jobId: job.id };
}

async function ownJob(jobId: string) {
  const { user } = await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("jobs").select("id").eq("id", jobId).maybeSingle();
  if (!data) throw new Error("找不到這個職缺");
  return { user, supabase };
}

export async function generateBankAction(jobId: string): Promise<{ error: string | null; count?: number }> {
  const { user } = await ownJob(jobId);
  const blocked = await prepGuard(adminClient(), user.id);
  if (blocked) return { error: blocked };
  try {
    const r = await withUsage(user.id, "bank", (usage) => generateBank(adminClient(), jobId, user.id, usage));
    revalidatePath(`/app/jobs/${jobId}`);
    return { error: null, count: r.count };
  } catch (e) {
    return { error: sayError(e, "出題沒有成功，請再按一次。") };
  }
}

export async function reanalyzeAction(jobId: string): Promise<{ error: string | null }> {
  const { user } = await ownJob(jobId);
  const blocked = await prepGuard(adminClient(), user.id);
  if (blocked) return { error: blocked };
  try {
    await withUsage(user.id, "prep", (usage) => analyzeJob(adminClient(), jobId, user.id, usage));
  } catch (e) {
    return { error: sayError(e, "這次沒有比對成功，請稍後再按一次。") };
  }
  revalidatePath(`/app/jobs/${jobId}`);
  return { error: null };
}

const QuestionPatch = z.object({
  draft: z.string().max(5000).optional(),
  key_points: z.array(z.string().max(300)).max(8).optional(),
  status: z.enum(["draft", "finalized"]).optional(),
  text: z.string().trim().min(2).max(500).optional(),
});

export async function updateQuestion(questionId: string, patch: z.infer<typeof QuestionPatch>): Promise<{ error: string | null }> {
  await requireProfile();
  const supabase = await createClient();
  const p = QuestionPatch.safeParse(patch);
  if (!p.success) return { error: "欄位有誤" };
  const { data, error } = await supabase.from("questions").update({ ...p.data, updated_at: new Date().toISOString() }).eq("id", questionId).select("id,job_id,text").single();
  if (error || !data) return { error: error ? sayError(error, "沒有儲存成功，請再試一次。") : "找不到這一題，請重新整理頁面。" };
  if (p.data.text) await refreshQuestionEmbedding(supabase, questionId, p.data.text);
  revalidatePath(`/app/jobs/${data.job_id}`);
  return { error: null };
}

export async function addQuestion(jobId: string, text: string, origin: "manual" | "live_asked" | "report_weak" = "manual"): Promise<{ error: string | null }> {
  const { supabase } = await ownJob(jobId);
  const t = text.trim();
  if (t.length < 2) return { error: "題目太短" };
  const { data: existing } = await supabase.from("questions").select("id").eq("job_id", jobId).eq("text", t).maybeSingle();
  if (existing) return { error: null };
  const { count } = await supabase.from("questions").select("id", { count: "exact", head: true }).eq("job_id", jobId);
  const { error } = await supabase.from("questions").insert({
    job_id: jobId,
    category: "behavioral",
    text: t,
    origin,
    sort: count ?? 0,
    embedding: toPgVector(embed(t)),
    missing_facts: [],
  });
  if (error) return { error: sayError(error, "沒有儲存成功，請再試一次。") };
  revalidatePath(`/app/jobs/${jobId}`);
  return { error: null };
}

export async function deleteQuestion(questionId: string): Promise<{ error: string | null }> {
  await requireProfile();
  const supabase = await createClient();
  const { data, error } = await supabase.from("questions").delete().eq("id", questionId).select("job_id").maybeSingle();
  if (error) return { error: sayError(error, NOT_DELETED) };
  if (data) revalidatePath(`/app/jobs/${data.job_id}`);
  return { error: null };
}

export async function updateResumeText(resumeId: string, jobId: string, text: string): Promise<{ error: string | null }> {
  const { user } = await requireProfile();
  const supabase = await createClient();
  if (text.trim().length < 20) return { error: "履歷內容太短" };
  const blocked = await prepGuard(adminClient(), user.id);
  if (blocked) return { error: blocked };
  let saved = false;
  try {
    await withUsage(user.id, "prep", async (usage) => {
      const parsed = await parseResumeText(text, usage);
      const { error } = await supabase.from("resumes").update({ text, parsed }).eq("id", resumeId);
      if (error) throw error;
      saved = true;
      await analyzeJob(adminClient(), jobId, user.id, usage);
    });
  } catch (e) {
    return { error: sayError(e, saved ? "履歷存好了，但和職缺的比對沒有成功，請再按一次。" : "履歷沒有儲存成功，請再按一次。") };
  }
  revalidatePath(`/app/jobs/${jobId}`);
  return { error: null };
}

/** 刪除整個職缺：場次、逐字稿、提示卡、題庫一併刪除（資料庫串聯刪除），錄音與只屬於此職缺的履歷檔案也刪除 */
// 刪除由伺服器執行（使用者不能直接刪資料表）：檔案與資料列一起刪，不會留下孤兒檔案。用量帳本不受影響。
export async function deleteJob(jobId: string): Promise<{ error: string | null }> {
  const { user } = await ownJob(jobId);
  const db = adminClient();
  const { data: job } = await db.from("jobs").select("resume_id").eq("id", jobId).eq("user_id", user.id).single();
  if (!job) return { error: "找不到這個職缺，請重新整理頁面。" };
  const { data: sessions, error: listErr } = await db.from("sessions").select("id,status,recording_path").eq("job_id", jobId).eq("user_id", user.id);
  if (listErr) return { error: sayError(listErr, NOT_DELETED) }; // 查不到場次就不刪，免得留下沒人清的錄音
  // 進行中的場次先結算，用量照常計入額度
  for (const s of sessions ?? []) if (s.status === "active") await endSession(db, s.id, 0);
  const recs = (sessions ?? []).map((s) => s.recording_path).filter(Boolean) as string[];
  if (recs.length) {
    const { error: rmErr } = await db.storage.from("recordings").remove(recs);
    if (rmErr) return { error: sayError(rmErr, NOT_DELETED) };
  }
  const { error } = await db.from("jobs").delete().eq("id", jobId).eq("user_id", user.id);
  if (error) return { error: sayError(error, NOT_DELETED) };
  if (job.resume_id) {
    const { count } = await db.from("jobs").select("id", { count: "exact", head: true }).eq("resume_id", job.resume_id);
    // 查不到數量（查詢失敗）時不刪，避免刪掉別的職缺還在用的履歷
    if (count === 0) {
      const { data: r } = await db.from("resumes").select("file_path").eq("id", job.resume_id).eq("user_id", user.id).single();
      // 履歷資料列使用者自己可以改，檔案只刪自己資料夾裡的
      if (r?.file_path?.startsWith(`${user.id}/`) && !r.file_path.includes("..")) await db.storage.from("resumes").remove([r.file_path]);
      await db.from("resumes").delete().eq("id", job.resume_id).eq("user_id", user.id);
    }
  }
  revalidatePath("/app");
  redirect("/app?deleted=1");
}
