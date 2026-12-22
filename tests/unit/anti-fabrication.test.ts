// 完成條件 11：四類職務的提示卡（第一行、重點、完整示範回答、可用經歷）與檢討報告示範回答，
// 公司名、職稱、數字都能在履歷或定稿答案中找到；缺素材時列「需要補充的事實」；知識題與專業題有把握程度。
import { describe, expect, it } from "vitest";
import { findViolations } from "../../src/core/guard";
import { corpusFor, guardCard, guardFirstLine, validateReport } from "../../src/core/safety";
import { FakeAI } from "../../src/core/ai/fake";
import { PERSONAS } from "../fixtures/personas";
import type { JobContext } from "../../src/core/ai/provider";

const ai = new FakeAI();

function ctxOf(p: (typeof PERSONAS)[number], finalized: { question: string; answer: string }[] = []): JobContext {
  return { company: p.company, title: p.title, category: p.key, language: p.language, resumeText: p.resume, jdText: p.jd, finalizedAnswers: finalized };
}

const PERSONAL_QS = { zh: ["請先簡單自我介紹。", "請談談你最近做過最有挑戰的專案？", "說一個你和同事意見不合的經驗。"], en: ["Please briefly introduce yourself.", "Tell me about your most challenging project.", "Describe a conflict with a teammate."] };
const KNOWLEDGE_QS = { zh: ["什麼是資料庫索引？為什麼會讓查詢變快？"], en: ["What is a database index and why does it speed up queries?"] };
// 履歷裡沒有的經驗：不能補寫，只能列為需要補充的事實
const MISSING_QS = { zh: ["你在 Amazon 帶過多大的團隊？營收成長了多少？"], en: ["How large was the team you led at Amazon and how much did revenue grow?"] };

describe("提示卡與示範回答不編造（四類職務、中英文）", () => {
  for (const p of PERSONAS) {
    const lang = p.language;
    it(`${p.key}（${lang}）`, async () => {
      const finalized = [{ question: "為什麼想來我們公司？", answer: `我想加入${p.company}，因為職缺內容和我過去的經驗相符。` }];
      const ctx = ctxOf(p, finalized);
      const corpus = corpusFor(ctx);
      const ask = async (q: string) => {
        const input = { ctx, question: q, previous: [], isFollowUp: false };
        const first = guardFirstLine((await ai.liveFirstLine(input)).data.firstLine, corpus, q, false);
        const g = guardCard((await ai.liveCard(input)).data, corpus, q);
        return { first, card: g.card };
      };
      for (const q of PERSONAL_QS[lang]) {
        const { first, card } = await ask(q);
        const all = [first, card.firstLine, ...card.points, card.full, card.experience].join("\n");
        expect(findViolations(all, corpusFor(ctx, [q]))).toEqual([]);
      }
      for (const q of KNOWLEDGE_QS[lang]) {
        const { card } = await ask(q);
        expect(card.isKnowledge).toBe(true);
        expect(["high", "medium", "low"]).toContain(card.confidence);
        // 知識題的第一人稱句子仍不可編造經歷
        expect(findViolations([card.firstLine, ...card.points, card.full].join("\n"), corpusFor(ctx, [q]), "knowledge")).toEqual([]);
      }
      for (const q of MISSING_QS[lang]) {
        const { card } = await ask(q);
        const all = [card.firstLine, ...card.points, card.full, card.experience].join("\n");
        expect(findViolations(all, corpusFor(ctx, [q]))).toEqual([]);
        // 第一人稱的句子不能把 Amazon 當成自己的經歷
        for (const line of all.split(/(?<=[。！？.!?])\s*|\n/)) if (/我|\bI\b|\bmy\b|\bwe\b/i.test(line)) expect(line).not.toMatch(/Amazon/);
        expect(card.missingFacts.join("")).toContain("Amazon");
      }
    });
  }
});

describe("模型輸出被編造時，最後送到畫面的版本已移除並改列需要補充的事實", () => {
  it("提示卡", () => {
    const p = PERSONAS[0];
    const corpus = corpusFor(ctxOf(p));
    const g = guardCard(
      {
        firstLine: "我在宏星半導體擔任技術長，帶領 80 人團隊。",
        points: ["營收成長 450%", `我在${p.company}的經驗與職缺相符`],
        experience: "在宏星半導體擔任技術長",
        full: "我在宏星半導體擔任技術長，帶領 80 人團隊，營收成長 450%。",
        isKnowledge: false,
        confidence: null,
        stallLine: "",
        missingFacts: [],
        translation: "",
        glossary: [],
      },
      corpus,
      "請先簡單自我介紹。",
    );
    const all = [g.card.firstLine, ...g.card.points, g.card.full, g.card.experience].join("\n");
    expect(all).not.toContain("宏星半導體");
    expect(all).not.toContain("450");
    expect(g.card.missingFacts.join("")).toMatch(/宏星半導體|450|80/);
  });

  it("題目提到的公司不能被當成自己的經歷，只能提到", () => {
    const p = PERSONAS[0];
    const q = "你在 Google 帶過多大的團隊？";
    const g = guardCard(
      {
        firstLine: "我在 Google 帶過團隊。",
        points: ["Google 重視跨團隊合作", "我在 Google 帶過團隊"],
        experience: "",
        full: "我在 Google 帶過團隊。",
        isKnowledge: false,
        confidence: null,
        stallLine: "",
        missingFacts: [],
        translation: "",
        glossary: [],
      },
      corpusFor(ctxOf(p)),
      q,
    );
    expect(g.card.points).toEqual(["Google 重視跨團隊合作"]);
    expect(g.card.full).toBe("");
    expect(g.card.firstLine).not.toContain("Google");
    expect(g.card.missingFacts.join("")).toContain("題目提到「Google」");
  });
});

describe("檢討報告的示範回答與引文不編造（四類職務）", () => {
  for (const p of PERSONAS) {
    it(p.key, async () => {
      const ctx = ctxOf(p);
      const answers = p.language === "en" ? ["I worked on the main project described in my resume.", "I like to plan carefully before I start."] : ["我在履歷上的專案裡負責主要的開發與協調。", "我做事前會先規劃，再分工執行。"];
      const turns = [
        { role: "interviewer" as const, text: PERSONAL_QS[p.language][0] },
        { role: "candidate" as const, text: answers[0] },
        { role: "interviewer" as const, text: PERSONAL_QS[p.language][1] },
        { role: "candidate" as const, text: answers[1] },
      ];
      const raw = (await ai.report(ctx, "mock", turns)).data;
      const v = validateReport(raw, answers, corpusFor(ctx, answers));
      for (const q of v.report.perQuestion) {
        if (q.quote) expect(answers.some((a) => a.includes(q.quote))).toBe(true);
        expect(findViolations(q.rewrite, corpusFor(ctx, [...answers, q.question]))).toEqual([]);
      }
      expect(v.report.nextSteps).toHaveLength(3);
    });
  }
});
