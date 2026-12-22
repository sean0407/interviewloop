import { describe, expect, it } from "vitest";
import { buildCorpus, findViolations, guardText } from "../../src/core/guard";
import { corpusFor, guardBankItem, guardCard, validateReport } from "../../src/core/safety";
import { FakeAI, fakeParseJd, fakeParseResume } from "../../src/core/ai/fake";
import { PERSONAS, TECH } from "../fixtures/personas";
import type { JobContext } from "../../src/core/ai/provider";
import type { BankItem, CardFull, Report } from "../../src/core/ai/schemas";

function ctxOf(p: (typeof PERSONAS)[number]): JobContext {
  return { company: p.company, title: p.title, category: p.key, language: p.language, resumeText: p.resume, jdText: p.jd, finalizedAnswers: [] };
}

describe("防編造檢查", () => {
  const corpus = buildCorpus([TECH.resume, TECH.company, TECH.title]);

  it("履歷中有的公司、職稱、數字都通過", () => {
    const ok = "我在星河雲端科技擔任後端工程師時，將平均回應時間從 800ms 降到 250ms。";
    expect(findViolations(ok, corpus)).toEqual([]);
  });

  it("找出編造的公司、職稱與數字", () => {
    const bad = "我在銀河數位公司擔任資深架構師經理，把營收提升了 300%。";
    const v = findViolations(bad, corpus);
    const kinds = v.map((x) => `${x.kind}:${x.value}`);
    expect(kinds).toContain("company:銀河數位公司");
    expect(kinds).toContain("number:300");
    expect(kinds.some((k) => k.startsWith("title:"))).toBe(true);
  });

  it("沒有公司字尾的名稱：描述自己任職的句子也會檢查；團隊、專案等泛稱不算", () => {
    const kinds = (t: string, c = corpus) => findViolations(t, c).map((x) => `${x.kind}:${x.value}`);
    expect(kinds("我在蝦皮擔任主管，帶領八個人。")).toContain("company:蝦皮");
    expect(kinds("後來我加入星辰後，負責支付系統。")).toContain("company:星辰");
    expect(kinds("我曾任職於河馬，負責後端。")).toContain("company:河馬");
    // 素材裡有的名稱通過（履歷寫「星河雲端科技」，回答簡稱「星河雲端」也找得到）
    expect(kinds("我在星河雲端擔任後端工程師。")).toEqual([]);
    const withShopee = buildCorpus([TECH.resume, "2019–2021 蝦皮 主管"]);
    expect(kinds("我在蝦皮擔任主管。", withShopee)).toEqual([]);
    // 泛稱不是公司名稱
    for (const t of ["我在團隊中擔任協調的角色。", "我在這個專案擔任主要負責人。", "我在前一份工作擔任窗口。", "我在學校實習過。", "我加入團隊後先熟悉系統。", "我在大學擔任助教。", "我在高中擔任社長。", "我在實驗室任職兩年。", "我在學生會擔任幹部。"]) {
      expect(kinds(t).filter((k) => k.startsWith("company:")), t).toEqual([]);
    }
  });

  it("英文的公司名與職稱也會檢查", () => {
    const c = buildCorpus(["Campus Coffee Club | Event Lead | 2023/09 – 2024/06", "Organized 6 tasting events with a total of 300 attendees"]);
    expect(findViolations("At Campus Coffee Club, as an Event Lead, I organized 6 tasting events with 300 attendees.", c)).toEqual([]);
    const v = findViolations("At Google, I was a Senior Product Manager and grew revenue by 40%.", c);
    expect(v.map((x) => x.value)).toEqual(expect.arrayContaining(["Google", "40"]));
  });

  it("中文寫的數字也會檢查（二十人、百分之三十、三成、三十萬）", () => {
    const c = buildCorpus(["帶領 20 人團隊，轉換率提升 30%，預算 30 萬"]);
    expect(findViolations("我帶領二十人的團隊，把轉換率提升百分之三十，預算三十萬元。", c)).toEqual([]);
    expect(findViolations("轉換率提升三成。", c)).toEqual([]);
    const v = findViolations("我帶領四十五人的團隊，營收成長百分之八十，省下兩千三百萬。", c);
    expect(v.map((x) => x.value)).toEqual(expect.arrayContaining(["45", "80", "2300"]));
    // 常用語不當成數字：「一次」「十分」「千萬不要」
    expect(findViolations("我一次就上手，這件事十分重要，千萬不要忽略。", c)).toEqual([]);
  });

  it("中文數字在句尾、標點前或接「多」「歲」時也會檢查；兩成也算", () => {
    const c = buildCorpus(["帶領 20 人團隊，轉換率提升 30%，預算 30 萬"]);
    const vals = (t: string) => findViolations(t, c).map((x) => x.value);
    expect(vals("我讓營收做到兩百萬。")).toContain("200");
    expect(vals("我帶過五十多人。")).toContain("50");
    expect(findViolations("我的業績成長了兩成。", buildCorpus(["轉換率提升 30%"])).map((x) => x.value)).toContain("20");
    expect(vals("我們做到一億。")).toContain("1");
    expect(vals("我二十歲就開始工作")).toEqual([]); // 20 在素材裡
    expect(vals("我帶過二十多人，")).toEqual([]);
  });

  it("移除有問題的句子，保留其他句子", () => {
    const g = guardText("我在星河雲端科技擔任後端工程師。我也曾在銀河數位公司帶領 50 人團隊。", corpus);
    expect(g.text).toBe("我在星河雲端科技擔任後端工程師。");
    expect(g.violations.length).toBeGreaterThan(0);
  });

  it("知識題模式只檢查第一人稱的句子", () => {
    const text = "IFRS 15 有 5 個步驟。我在穩泰事務所查核過 80 家公司。";
    const v = findViolations(text, buildCorpus(["會計系"]), "knowledge");
    expect(v.every((x) => x.sentence.includes("我"))).toBe(true);
    expect(v.length).toBeGreaterThan(0);
  });

  it("題庫擬答被編造時，會改列為需要補充的事實", () => {
    const item: BankItem = {
      category: "behavioral",
      text: "請分享一次你帶領團隊的經驗。",
      why: "",
      keyPoints: ["我帶領 15 人團隊完成專案"],
      draft: "我在星河雲端科技擔任後端工程師。我在 Google 擔任技術經理，帶領 15 人團隊。",
      pitfalls: [],
      missingFacts: [],
      confidence: null,
      variants: [],
    };
    const g = guardBankItem(item, corpus);
    expect(g.item.draft).toBe("我在星河雲端科技擔任後端工程師。");
    expect(g.item.keyPoints).toEqual([]);
    expect(g.item.missingFacts.join("")).toContain("15");
  });

  it("提示卡被編造時，移除並補上需要補充的事實", () => {
    const card: CardFull = {
      firstLine: "我在星河雲端科技把錯誤率降到 0.3%。",
      points: ["我曾經管理 2000 萬預算"],
      experience: "星河雲端科技｜後端工程師",
      full: "我在星河雲端科技擔任後端工程師。我曾在月光銀行擔任資料長。",
      isKnowledge: false,
      confidence: null,
      stallLine: "",
      missingFacts: [],
      translation: "",
      glossary: [],
    };
    const g = guardCard(card, corpus, "你最有成就感的事是什麼？");
    expect(g.card.firstLine).toContain("0.3%");
    expect(g.card.points).toEqual([]);
    expect(g.card.full).not.toContain("月光銀行");
    expect(g.card.missingFacts.length).toBeGreaterThan(0);
  });

  it("報告引文必須出自逐字稿，示範回答不可編造", () => {
    const report: Report = {
      overall: 3,
      dimensions: {
        relevance: { score: 3, reason: "" },
        structure: { score: 3, reason: "" },
        specificity: { score: 3, reason: "" },
        fit: { score: 3, reason: "" },
        delivery: { score: 3, reason: "" },
      },
      perQuestion: [{ question: "自我介紹", testing: "", covered: "", missed: "", quote: "我是一個很棒的人（不存在的引文）", rewrite: "我在超新星公司當了十年總監，營收成長 500%。" }],
      nextSteps: [],
      englishIssues: [],
    };
    const r = validateReport(report, ["我是林小安，做過後端工程師。", "我喜歡寫測試。"], corpus);
    expect(["我是林小安，做過後端工程師。", "我喜歡寫測試。"]).toContain(r.report.perQuestion[0].quote);
    expect(r.report.perQuestion[0].rewrite).toBe("");
    expect(r.fixedQuotes).toBe(1);
  });
});

describe("四類職務的假實作輸出都通過防編造檢查", () => {
  const ai = new FakeAI();
  for (const p of PERSONAS) {
    it(`${p.key}：題庫 15–25 題，擬答與重點沒有找不到出處的事實`, async () => {
      const ctx = ctxOf(p);
      const resume = fakeParseResume(p.resume);
      const jd = fakeParseJd(p.jd);
      const bank = (await ai.generateBank(ctx, resume, jd)).data;
      expect(bank.questions.length).toBeGreaterThanOrEqual(15);
      expect(bank.questions.length).toBeLessThanOrEqual(25);
      const corpus = corpusFor(ctx);
      for (const q of bank.questions) {
        const g = guardBankItem(q, corpus);
        // 守門之後的結果再檢查一次必須完全乾淨
        expect(findViolations(g.item.draft, corpus, q.category === "professional" ? "knowledge" : "personal").filter((v) => !q.text.includes(v.value))).toEqual([]);
        if (q.category === "professional") expect(g.item.confidence).not.toBeNull();
      }
      const cats = new Set(bank.questions.map((q) => q.category));
      expect(cats).toEqual(new Set(["intro", "behavioral", "professional", "situational", "reverse"]));
    });
  }
});
