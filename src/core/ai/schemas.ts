// 模型輸出的結構定義。假實作與 Claude 轉接器都輸出這些結構，Claude 以結構化輸出強制格式。
import { z } from "zod";

export const Confidence = z.enum(["high", "medium", "low"]);
export type Confidence = z.infer<typeof Confidence>;

export const ResumeParsed = z.object({
  name: z.string(),
  summary: z.string(),
  experiences: z.array(z.object({ company: z.string(), title: z.string(), period: z.string(), highlights: z.array(z.string()) })),
  skills: z.array(z.string()),
  projects: z.array(z.object({ name: z.string(), description: z.string() })),
  education: z.array(z.object({ school: z.string(), degree: z.string(), period: z.string() })),
});
export type ResumeParsed = z.infer<typeof ResumeParsed>;

export const JdParsed = z.object({
  responsibilities: z.array(z.string()),
  requirements: z.array(z.string()),
  pluses: z.array(z.string()),
});
export type JdParsed = z.infer<typeof JdParsed>;

export const Fit = z.object({
  summary: z.string(),
  matched: z.array(z.object({ requirement: z.string(), evidence: z.string() })),
  gaps: z.array(z.string()),
  likelyProbes: z.array(z.string()),
});
export type Fit = z.infer<typeof Fit>;

export const QuestionCategory = z.enum(["intro", "behavioral", "professional", "situational", "reverse"]);
export type QuestionCategory = z.infer<typeof QuestionCategory>;

export const BankItem = z.object({
  category: QuestionCategory,
  text: z.string(),
  why: z.string(),
  keyPoints: z.array(z.string()),
  draft: z.string(),
  pitfalls: z.array(z.string()),
  missingFacts: z.array(z.string()),
  confidence: Confidence.nullable(),
  variants: z.array(z.string()),
});
export type BankItem = z.infer<typeof BankItem>;

export const Bank = z.object({ questions: z.array(BankItem) });
export type Bank = z.infer<typeof Bank>;

// 提示卡：第一行最先出現，其餘內容隨後補上
export const CardFirst = z.object({ firstLine: z.string() });
export type CardFirst = z.infer<typeof CardFirst>;

// 欄位順序就是模型產生的順序：先知道是不是知識題，逐句串流時才能用對的防編造標準。
export const CardFull = z.object({
  isKnowledge: z.boolean(),
  confidence: Confidence.nullable(),
  firstLine: z.string(),
  points: z.array(z.string()),
  experience: z.string(),
  full: z.string(),
  stallLine: z.string(), // 沒把握時可以爭取時間或坦白說明的說法
  missingFacts: z.array(z.string()),
  translation: z.string(), // 英文面試時，問題的中文翻譯；中文面試為空字串
  glossary: z.array(z.object({ term: z.string(), zh: z.string() })),
});
export type CardFull = z.infer<typeof CardFull>;

export const CodeLanguage = z.enum(["python", "javascript", "java", "cpp", "sql"]);
export type CodeLanguage = z.infer<typeof CodeLanguage>;

export const CodeHint = z.object({
  title: z.string(),
  testing: z.string(), // 這題在考什麼
  steps: z.array(z.string()),
  complexity: z.string(),
  edgeCases: z.array(z.string()),
  talkTrack: z.string(),
  confidence: Confidence,
  uncertainNote: z.string(),
});
export type CodeHint = z.infer<typeof CodeHint>;

export const CodeSolution = z.object({ language: CodeLanguage, code: z.string(), note: z.string() });
export type CodeSolution = z.infer<typeof CodeSolution>;

export const ProblemRead = z.object({ text: z.string(), confidence: Confidence });
export type ProblemRead = z.infer<typeof ProblemRead>;

export const MockTurn = z.object({
  reply: z.string(), // 面試官要說的話
  kind: z.enum(["question", "followup", "probe", "closing", "end"]),
  baseQuestion: z.string(), // 這一輪對應的主題目
});
export type MockTurn = z.infer<typeof MockTurn>;

export const Dimension = z.object({ score: z.number().int().min(1).max(5), reason: z.string() });

export const Report = z.object({
  overall: z.number().int().min(1).max(5),
  dimensions: z.object({ relevance: Dimension, structure: Dimension, specificity: Dimension, fit: Dimension, delivery: Dimension }),
  perQuestion: z.array(
    z.object({
      question: z.string(),
      testing: z.string(),
      covered: z.string(),
      missed: z.string(),
      quote: z.string(), // 逐字稿中的原文，必須逐字出現在逐字稿
      rewrite: z.string(),
    }),
  ),
  nextSteps: z.array(z.object({ title: z.string(), detail: z.string(), retryQuestion: z.string() })),
  englishIssues: z.array(z.string()),
});
export type Report = z.infer<typeof Report>;

export const Paraphrases = z.object({ variants: z.array(z.string()) });
