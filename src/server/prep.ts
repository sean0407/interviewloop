// 準備流程：履歷檔案轉文字、解析履歷與 JD、契合度摘要、產生題庫（經過防編造檢查後才寫入）。
import { UserError } from "@/core/say-error";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAI, tracked } from "../core/ai";
import type { ResumeParsed } from "../core/ai/schemas";
import { embed, toPgVector } from "../core/embed";
import type { LlmUsage } from "../core/pricing";
import { corpusFor, guardBankItem } from "../core/safety";
import { loadJobContext } from "./context";
import { logError } from "./admin";

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;

export async function extractResumeText(buf: Buffer, filename: string, mime: string): Promise<string> {
  const lower = filename.toLowerCase();
  if (mime === "application/pdf" || lower.endsWith(".pdf")) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    return text.trim();
  }
  if (lower.endsWith(".docx") || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const mammoth = await import("mammoth");
    const r = await mammoth.extractRawText({ buffer: buf });
    return r.value.trim();
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md") || mime.startsWith("text/")) return buf.toString("utf8").trim();
  throw new UserError("不支援這種檔案，請上傳 PDF、DOCX 或純文字檔。");
}

/**
 * 準備流程的模型呼叫沒有場次。呼叫端傳入一個陣列，每次呼叫（包含失敗的）都把用量接上去，
 * 中途失敗時前面已花掉的部分也不會漏記。
 */
export type PrepUsage = LlmUsage[];
const into = (usage: PrepUsage) => (u: LlmUsage[]) => usage.push(...u);

export function parseResumeText(text: string, usage: PrepUsage): Promise<ResumeParsed> {
  return tracked(getAI().parseResume(text), into(usage));
}

/** 解析 JD 並產生契合度摘要，寫回職缺 */
export async function analyzeJob(db: SupabaseClient, jobId: string, userId: string, usage: PrepUsage): Promise<void> {
  const ai = getAI();
  const { job, ctx } = await loadJobContext(db, jobId, userId);
  const jd = await tracked(ai.parseJd(job.jd_text, job.language), into(usage));
  let resumeParsed: ResumeParsed | null = null;
  if (job.resume_id) {
    const { data } = await db.from("resumes").select("parsed,text").eq("id", job.resume_id).single();
    resumeParsed = (data?.parsed as ResumeParsed) ?? null;
    if (!resumeParsed && data?.text) {
      resumeParsed = await parseResumeText(data.text, usage);
      await db.from("resumes").update({ parsed: resumeParsed }).eq("id", job.resume_id);
    }
  }
  const fit = resumeParsed ? await tracked(ai.analyzeFit(ctx, resumeParsed, jd), into(usage)) : null;
  await db.from("jobs").update({ jd_parsed: jd, fit }).eq("id", jobId);
}

/** 產生題庫並寫入。既有的定稿題目保留，其餘未定稿的題目會被新的題庫取代 */
export async function generateBank(db: SupabaseClient, jobId: string, userId: string, usage: PrepUsage): Promise<{ count: number; violations: number }> {
  const ai = getAI();
  await db.from("jobs").update({ bank_status: "generating" }).eq("id", jobId);
  try {
    const { job, ctx } = await loadJobContext(db, jobId, userId);
    const { data: r } = job.resume_id ? await db.from("resumes").select("parsed,text").eq("id", job.resume_id).single() : { data: null };
    const resume = (r?.parsed as ResumeParsed) ?? (await parseResumeText(r?.text ?? "", usage));
    const jd = (job.jd_parsed as never) ?? (await tracked(ai.parseJd(job.jd_text, job.language), into(usage)));
    const res = await tracked(ai.generateBank(ctx, resume, jd), into(usage));
    const corpus = corpusFor(ctx);
    let violations = 0;
    const { data: existing } = await db.from("questions").select("id,text,status").eq("job_id", jobId);
    const keepTexts = new Set((existing ?? []).filter((q) => q.status === "finalized").map((q) => q.text));
    const toDelete = (existing ?? []).filter((q) => q.status !== "finalized" && q.text && true).map((q) => q.id);
    if (toDelete.length) await db.from("questions").delete().in("id", toDelete);
    let sort = (existing ?? []).length;
    for (const raw of res.questions) {
      if (keepTexts.has(raw.text)) continue;
      const g = guardBankItem(raw, corpus);
      violations += g.violations.length;
      const it = g.item;
      const { data: q, error } = await db
        .from("questions")
        .insert({
          user_id: userId,
          job_id: jobId,
          category: it.category,
          text: it.text,
          why: it.why,
          key_points: it.keyPoints,
          draft: it.draft,
          pitfalls: it.pitfalls,
          missing_facts: it.missingFacts,
          confidence: it.confidence,
          status: "draft",
          origin: "bank",
          embedding: toPgVector(embed(it.text)),
          sort: sort++,
        })
        .select("id")
        .single();
      if (error) throw error;
      if (it.variants.length) {
        await db.from("question_variants").insert(it.variants.map((v) => ({ user_id: userId, question_id: q.id, text: v, embedding: toPgVector(embed(v)) })));
      }
    }
    await db.from("jobs").update({ bank_status: "ready" }).eq("id", jobId);
    return { count: res.questions.length, violations };
  } catch (e) {
    await db.from("jobs").update({ bank_status: "error" }).eq("id", jobId);
    await logError({ userId, source: "bank", message: (e as Error).message });
    throw e;
  }
}

/** 使用者編輯擬答後重新檢查：定稿的內容由使用者負責，只更新向量 */
export async function refreshQuestionEmbedding(db: SupabaseClient, questionId: string, text: string) {
  await db.from("questions").update({ embedding: toPgVector(embed(text)), updated_at: new Date().toISOString() }).eq("id", questionId);
}
