"use server";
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
  company: z.string().trim().min(1, "請填公司").max(100),
  title: z.string().trim().min(1, "請填職稱").max(100),
  category: z.enum(["tech", "marketing_sales", "finance_legal", "graduate"]),
  language: z.enum(["zh", "en"]),
  jd_text: z.string().trim().min(10, "請貼上職缺描述").max(20000),
  interview_date: z.string().optional(),
  notes: z.string().max(500).optional(),
});

/** 執行準備流程；不論成功、失敗或轉頁，已經花掉的模型用量都會記下來 */
async function withUsage<T>(userId: string, kind: "prep" | "bank", run: (usage: LlmUsage[]) => Promise<T>): Promise<T> {
  const usage: LlmUsage[] = [];
  try {
    return await run(usage);
  } finally {
    await recordUsageEvent(adminClient(), userId, kind, usage);
  }
}

export async function createJob(_prev: { error: string | null }, form: FormData): Promise<{ error: string | null }> {
  const { user, profile } = await requireProfile();
  return withUsage(user.id, "prep", (usage) => createJobWith(user, profile, form, usage));
}

type Member = Awaited<ReturnType<typeof requireProfile>>;
async function createJobWith(user: Member["user"], profile: Member["profile"], form: FormData, usage: LlmUsage[]): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const parsed = JobInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "欄位有誤" };
  const input = parsed.data;

  const plans = await loadPlans(adminClient());
  const { count } = await supabase.from("jobs").select("id", { count: "exact", head: true });
  const can = canCreateJob({ profile, plans, now: new Date(), spend: { monthSpendUsd: 0, capTwd: 1, usdToTwd: 1, warnRatio: 1 }, jobsCount: count ?? 0 });
  if (!can.ok) return { error: `${can.message}（可到方案頁查看）` };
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
        if (upErr) return { error: `上傳失敗：${upErr.message}` };
      } else {
        text = String(form.get("resume_text") ?? "").trim();
      }
      if (text.length < 20) return { error: "履歷內容太短或讀不到文字（掃描檔請改用貼上文字）。" };
      const resumeParsed = await parseResumeText(text, usage);
      const { data: r, error } = await supabase.from("resumes").insert({ name, file_path: filePath, text, parsed: resumeParsed }).select("id").single();
      if (error) return { error: error.message };
      resumeId = r.id;
    }
  } catch (e) {
    return { error: (e as Error).message };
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
  if (error) return { error: /max_jobs/.test(error.message) ? "目前方案的目標職缺數已達上限（可到方案頁查看）" : error.message };
  try {
    await analyzeJob(adminClient(), job.id, user.id, usage);
  } catch (e) {
    return { error: `職缺已建立，但解析失敗：${(e as Error).message}` };
  }
  redirect(`/app/jobs/${job.id}`);
}

async function ownJob(jobId: string) {
  const { user } = await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("jobs").select("id").eq("id", jobId).maybeSingle();
  if (!data) throw new Error("找不到這個目標職缺");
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
    return { error: `產生題庫失敗：${(e as Error).message}` };
  }
}

export async function reanalyzeAction(jobId: string) {
  const { user } = await ownJob(jobId);
  const blocked = await prepGuard(adminClient(), user.id);
  if (blocked) throw new Error(blocked);
  await withUsage(user.id, "prep", (usage) => analyzeJob(adminClient(), jobId, user.id, usage));
  revalidatePath(`/app/jobs/${jobId}`);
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
  if (error || !data) return { error: error?.message ?? "找不到題目" };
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
    missing_facts: ["這題是你在面試中被問到的，請寫下你的回答並定稿"],
  });
  if (error) return { error: error.message };
  revalidatePath(`/app/jobs/${jobId}`);
  return { error: null };
}

export async function deleteQuestion(questionId: string) {
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("questions").delete().eq("id", questionId).select("job_id").single();
  if (data) revalidatePath(`/app/jobs/${data.job_id}`);
}

export async function updateResumeText(resumeId: string, jobId: string, text: string): Promise<{ error: string | null }> {
  const { user } = await requireProfile();
  const supabase = await createClient();
  if (text.trim().length < 20) return { error: "履歷內容太短" };
  const blocked = await prepGuard(adminClient(), user.id);
  if (blocked) return { error: blocked };
  const failed = await withUsage(user.id, "prep", async (usage) => {
    const parsed = await parseResumeText(text, usage);
    const { error } = await supabase.from("resumes").update({ text, parsed }).eq("id", resumeId);
    if (error) return error.message;
    await analyzeJob(adminClient(), jobId, user.id, usage);
    return null;
  });
  if (failed) return { error: failed };
  revalidatePath(`/app/jobs/${jobId}`);
  return { error: null };
}

/** 刪除整個目標職缺：場次、逐字稿、提示卡、題庫一併刪除（資料庫串聯刪除），錄音與只屬於此職缺的履歷檔案也刪除 */
// 刪除由伺服器執行（使用者不能直接刪資料表）：檔案與資料列一起刪，不會留下孤兒檔案。用量帳本不受影響。
export async function deleteJob(jobId: string) {
  const { user } = await ownJob(jobId);
  const db = adminClient();
  const { data: job } = await db.from("jobs").select("resume_id").eq("id", jobId).eq("user_id", user.id).single();
  if (!job) throw new Error("找不到這個目標職缺");
  const { data: sessions } = await db.from("sessions").select("id,status,recording_path").eq("job_id", jobId).eq("user_id", user.id);
  // 進行中的場次先結算，用量照常計入額度
  for (const s of sessions ?? []) if (s.status === "active") await endSession(db, s.id, 0);
  const recs = (sessions ?? []).map((s) => s.recording_path).filter(Boolean) as string[];
  if (recs.length) {
    const { error: rmErr } = await db.storage.from("recordings").remove(recs);
    if (rmErr) throw new Error(`刪除錄音失敗：${rmErr.message}`);
  }
  const { error } = await db.from("jobs").delete().eq("id", jobId).eq("user_id", user.id);
  if (error) throw new Error(error.message);
  if (job.resume_id) {
    const { count } = await db.from("jobs").select("id", { count: "exact", head: true }).eq("resume_id", job.resume_id);
    if (!count) {
      const { data: r } = await db.from("resumes").select("file_path").eq("id", job.resume_id).eq("user_id", user.id).single();
      if (r?.file_path) await db.storage.from("resumes").remove([r.file_path]);
      await db.from("resumes").delete().eq("id", job.resume_id).eq("user_id", user.id);
    }
  }
  revalidatePath("/app");
  redirect("/app?deleted=1");
}
