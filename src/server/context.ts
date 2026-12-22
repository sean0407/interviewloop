// 讀取一個目標職缺的完整上下文（履歷、JD、定稿答案、題庫），供模型與即時協助使用。
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobContext } from "../core/ai/provider";
import type { BankQuestion } from "../core/live/bank";

export type JobRow = {
  id: string;
  user_id: string;
  company: string;
  title: string;
  category: JobContext["category"];
  language: "zh" | "en";
  jd_text: string;
  jd_parsed: unknown;
  resume_id: string | null;
  fit: unknown;
  interview_date: string | null;
  notes: string;
  bank_status: string;
  created_at: string;
};

export type QuestionRow = {
  id: string;
  job_id: string;
  user_id: string;
  category: BankQuestion["category"];
  text: string;
  why: string;
  key_points: string[];
  draft: string;
  pitfalls: string[];
  missing_facts: string[];
  confidence: "high" | "medium" | "low" | null;
  status: "draft" | "finalized";
  origin: string;
  sort: number;
};

export async function loadJobContext(db: SupabaseClient, jobId: string, userId: string): Promise<{ job: JobRow; ctx: JobContext; bank: BankQuestion[] }> {
  const { data: job, error } = await db.from("jobs").select("*").eq("id", jobId).eq("user_id", userId).single();
  if (error || !job) throw new Error("找不到這個目標職缺");
  let resumeText = "";
  if (job.resume_id) {
    const { data: r } = await db.from("resumes").select("text").eq("id", job.resume_id).eq("user_id", userId).single();
    resumeText = r?.text ?? "";
  }
  const { data: qs } = await db.from("questions").select("*").eq("job_id", jobId).eq("user_id", userId).order("sort");
  const { data: vs } = await db.from("question_variants").select("question_id,text").eq("user_id", userId);
  const variants = new Map<string, string[]>();
  for (const v of vs ?? []) variants.set(v.question_id, [...(variants.get(v.question_id) ?? []), v.text]);
  const rows = (qs ?? []) as QuestionRow[];
  const bank: BankQuestion[] = rows.map((q) => ({
    id: q.id,
    text: q.text,
    status: q.status,
    draft: q.draft,
    keyPoints: q.key_points ?? [],
    category: q.category,
    confidence: q.confidence,
    variants: variants.get(q.id) ?? [],
  }));
  const ctx: JobContext = {
    company: job.company,
    title: job.title,
    category: job.category,
    language: job.language,
    resumeText,
    jdText: job.jd_text,
    finalizedAnswers: rows.filter((q) => q.status === "finalized" && q.draft.trim()).map((q) => ({ question: q.text, answer: q.draft })),
  };
  return { job: job as JobRow, ctx, bank };
}
