import { describe, expect, it } from "vitest";
import { AI_RETRY_MS, LiveEngine, type EngineEvent } from "../../src/core/live/engine";
import { FakeAI } from "../../src/core/ai/fake";
import { AICallError, AIUnavailableError, type AIProvider } from "../../src/core/ai/provider";
import { parsePartialJson } from "../../src/core/ai/partial-json";
import type { CardFull } from "../../src/core/ai/schemas";
import type { BankQuestion } from "../../src/core/live/bank";
import { TECH } from "../fixtures/personas";

const ctx = { company: TECH.company, title: TECH.title, category: "tech" as const, language: "zh" as const, resumeText: TECH.resume, jdText: TECH.jd, finalizedAnswers: [] };

const bank: BankQuestion[] = [
  {
    id: "q-final",
    text: "請先簡單自我介紹。",
    status: "finalized",
    draft: "我是林小安，在星河雲端科技擔任後端工程師。我把訂單系統的平均回應時間從 800ms 降到 250ms。",
    keyPoints: ["後端工程師", "回應時間 800ms 降到 250ms"],
    category: "intro",
    confidence: null,
    variants: ["可以介紹一下你自己嗎？", "跟我們聊聊你的背景"],
  },
  {
    id: "q-draft",
    text: "如果主管給你的期限明顯不夠，你會怎麼做？",
    status: "draft",
    draft: "我會先確認哪些是一定要交付的部分，提出可行的範圍與時程選項。",
    keyPoints: ["先確認必要範圍", "提出選項"],
    category: "situational",
    confidence: null,
    variants: [],
  },
];

function setup(ai: AIProvider = new FakeAI()) {
  const events: EngineEvent[] = [];
  const engine = new LiveEngine({ ai, ctx, bank, emit: (e) => events.push(e) });
  const cards = () => events.filter((e): e is Extract<EngineEvent, { type: "card" }> => e.type === "card").map((e) => e.card);
  const last = () => {
    const all = cards();
    const byId = new Map(all.map((c) => [c.id, c]));
    return Array.from(byId.values()).pop();
  };
  return { engine, events, cards, last };
}

const flush = () => new Promise((r) => setTimeout(r, 20));

describe("即時協助引擎", () => {
  it("命中定稿答案：直接顯示，不呼叫模型，來源為定稿", async () => {
    let called = 0;
    const ai = new FakeAI();
    const spy: AIProvider = Object.assign(Object.create(ai), { liveCard: async (...a: Parameters<AIProvider["liveCard"]>) => (called++, ai.liveCard(...a)) });
    const { engine, last } = setup(spy);
    engine.onFinal("other", "可以先介紹一下你自己嗎？");
    await flush();
    const c = last()!;
    expect(c.source).toBe("finalized");
    expect(c.content.firstLine).toContain("林小安");
    expect(c.status).toBe("complete");
    expect(called).toBe(0);
  });

  it("命中未定稿題目：顯示擬答重點，來源為擬答", async () => {
    const { engine, last } = setup();
    engine.onFinal("other", "如果主管給你的期限明顯不夠，你會怎麼處理？");
    await flush();
    expect(last()!.source).toBe("draft");
  });

  it("題庫沒有的題目：當場生成並標示來源；追問會帶入上一題", async () => {
    const { engine, last } = setup();
    engine.onFinal("other", "你在上一份工作最有成就感的事是什麼？");
    await flush();
    const first = last()!;
    expect(first.source).toBe("generated");
    expect(first.content.firstLine.length).toBeGreaterThan(0);
    engine.onFinal("self", "我把回應時間降到 250ms。");
    engine.onFinal("other", "那你在這個專案裡具體負責哪一部分？");
    await flush();
    const follow = last()!;
    expect(follow.content.firstLine).toContain("接續上一題");
    expect(follow.content.firstLine).toContain("最有成就感");
  });

  it("使用者自己講話不觸發提示", async () => {
    const { engine, cards } = setup();
    engine.onFinal("self", "請問你們團隊有幾個人？");
    await flush();
    expect(cards()).toHaveLength(0);
  });

  it("閒聊不觸發，手動觸發可以補上", async () => {
    const { engine, cards } = setup();
    engine.onFinal("other", "接下來我介紹一下我們團隊");
    await flush();
    expect(cards()).toHaveLength(0);
    expect(engine.manualTrigger()).toBe(true);
    await flush();
    expect(cards().pop()!.trigger).toBe("manual");
  });

  it("模型失效：提示卡改為定稿答案清單，狀態顯示模型中斷", async () => {
    const ai = new FakeAI();
    const broken: AIProvider = Object.assign(Object.create(ai), {
      liveCard: async () => {
        throw new AIUnavailableError();
      },
      liveFirstLine: async () => {
        throw new AIUnavailableError();
      },
    });
    const { engine, last, events } = setup(broken);
    engine.typedQuestion("你最大的缺點是什麼？");
    await flush();
    const c = last()!;
    expect(c.source).toBe("unavailable");
    expect(c.content.finalizedList?.[0].question).toBe("請先簡單自我介紹。");
    expect(events.some((e) => e.type === "status" && e.ai === "down")).toBe(true);
  });

  it("暫停時不自動觸發", async () => {
    const { engine, cards } = setup();
    engine.setPaused(true);
    engine.onFinal("other", "你為什麼想應徵這個職位？");
    await flush();
    expect(cards()).toHaveLength(0);
  });

  it("程式題：依序產生考點、步驟、效率、邊界、講法，展開時產生程式碼並可切換語言", async () => {
    const { engine, last } = setup();
    await engine.codeProblemCard("Two Sum：給定整數陣列與目標值，找出相加等於目標的兩個索引。", "python");
    let c = last()!;
    expect(c.source).toBe("code");
    const h = c.content.code!.hint!;
    expect(h.testing).toBeTruthy();
    expect(h.steps.length).toBeGreaterThan(0);
    expect(h.complexity).toContain("O(n)");
    expect(h.edgeCases.length).toBeGreaterThan(0);
    expect(h.talkTrack).toBeTruthy();
    expect(c.content.code!.solutions.python!.code).toContain("def two_sum");
    await engine.codeSolution(c.id, "java");
    c = last()!;
    expect(c.content.code!.solutions.java!.code).toContain("class Solution");
    // 口頭追問帶入目前題目
    engine.onFinal("other", "可以更快嗎？時間複雜度是多少？");
    await flush();
    expect(last()!.content.firstLine).toContain("Two Sum");
  });

  const typed = (q: string) => (e: LiveEngine) => e.typedQuestion(q);
  const Q = "你在上一份工作最有成就感的事是什麼？";
  const full = (over: Partial<CardFull> = {}): CardFull => ({
    isKnowledge: false, confidence: null, firstLine: "我把訂單系統的回應時間降下來。", points: ["先找瓶頸", "再改索引"], experience: "", full: "我先找瓶頸。再改索引。", stallLine: "", missingFacts: [], translation: "", glossary: [], ...over,
  });
  /** 依序吐出指定的途中內容；gate 由測試控制何時完成 */
  function streaming(parts: Partial<CardFull>[], final: CardFull | Error, gate: Promise<void> = Promise.resolve()): AIProvider {
    return Object.assign(Object.create(new FakeAI()), {
      liveFirstLine: async () => {
        throw new AIUnavailableError();
      },
      liveCard: async (_i: unknown, onPartial?: (p: Partial<CardFull>) => void) => {
        for (const p of parts) onPartial?.(p);
        await gate;
        if (final instanceof Error) throw final;
        return { data: final, usage: [] };
      },
    });
  }

  it("逐句串流：完整卡產生完之前就先顯示第一行與已完成的重點", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const f = full();
    const { engine, cards, last } = setup(streaming([{ firstLine: f.firstLine }, { firstLine: f.firstLine, points: [f.points[0]] }], f, gate));
    typed(Q)(engine);
    await flush();
    expect(last()!.status).toBe("partial");
    expect(last()!.content.firstLine).toBe(f.firstLine);
    expect(last()!.content.points).toEqual(["先找瓶頸"]);
    expect(last()!.latencyFirstMs).not.toBeNull();
    open();
    await flush();
    expect(last()!.status).toBe("complete");
    expect(last()!.content.points).toEqual(f.points);
    expect(new Set(cards().map((c) => c.content.firstLine))).toEqual(new Set([f.firstLine]));
  });

  it("逐句串流：編造的內容從頭到尾都沒有送到畫面", async () => {
    const f = full({ firstLine: "我在 Google 帶過 87 人的團隊。", points: ["營收成長 456%", "先找瓶頸"], full: "我在蝦皮擔任主管。我先找瓶頸。" });
    const json = JSON.stringify(f);
    const parts = Array.from({ length: json.length }, (_, i) => parsePartialJson(json.slice(0, i)) as Partial<CardFull>);
    const { engine, cards, last } = setup(streaming(parts, f));
    typed(Q)(engine);
    await flush();
    // missingFacts 會列出被移除的名稱請使用者確認，不算宣稱
    const shown = JSON.stringify(cards().map((c) => ({ ...c.content, missingFacts: [] })));
    for (const bad of ["Google", "87", "456", "蝦皮"]) expect(shown).not.toContain(bad);
    expect(shown).toContain("先找瓶頸");
    expect(last()!.status).toBe("complete");
  });

  it("模型逾時一次後，隔幾秒的下一題會再試並恢復狀態", async () => {
    let t = 1000;
    let fail = true;
    const fake = new FakeAI();
    const ai: AIProvider = Object.assign(Object.create(fake), {
      liveCard: async (...a: Parameters<AIProvider["liveCard"]>) => {
        if (fail) throw new AIUnavailableError();
        return fake.liveCard(...a);
      },
    });
    const events: EngineEvent[] = [];
    const engine = new LiveEngine({ ai, ctx, bank, emit: (e) => events.push(e), now: () => t });
    typed(Q)(engine);
    await flush();
    expect(engine.aiDown).toBe(true);
    fail = false;
    t += AI_RETRY_MS;
    typed(Q)(engine);
    await flush();
    expect(engine.cards[engine.cards.length - 1].source).toBe("generated");
    const statuses = events.filter((e) => e.type === "status");
    expect(statuses[statuses.length - 1]).toMatchObject({ ai: "ok" });
  });

  it("第一行有兩句時，先顯示第一句，之後接成完整的第一行", async () => {
    const f = full({ firstLine: "我會先確認目標。再找出瓶頸。" });
    const { engine, cards, last } = setup(streaming([{ firstLine: "我會先確認目標。" }], f));
    typed(Q)(engine);
    await flush();
    expect(cards()[0].content.firstLine).toBe("我會先確認目標。");
    expect(last()!.content.firstLine).toBe(f.firstLine);
  });

  it("已顯示的第一行不會被換成別的句子", async () => {
    const f = full({ firstLine: "我會先找出瓶頸。" });
    const { engine, last } = setup(streaming([{ firstLine: "我會先確認目標。" }], f));
    typed(Q)(engine);
    await flush();
    expect(last()!.status).toBe("complete");
    expect(last()!.content.firstLine).toBe("我會先確認目標。");
  });

  it("較早的題目晚失敗，但更晚的題目已成功：不標成模型中斷", async () => {
    let failFirst!: () => void;
    const gate = new Promise<void>((r) => (failFirst = r));
    const fake = new FakeAI();
    let n = 0;
    const ai: AIProvider = Object.assign(Object.create(fake), {
      liveCard: async (...a: Parameters<AIProvider["liveCard"]>) => {
        if (++n > 1) return fake.liveCard(...a);
        await gate;
        throw new AIUnavailableError();
      },
    });
    const { engine } = setup(ai);
    typed(Q)(engine);
    typed(Q)(engine);
    await flush();
    failFirst();
    await flush();
    expect(engine.cards.some((c) => c.source === "unavailable")).toBe(true);
    expect(engine.aiDown).toBe(false);
  });

  it("串流到一半中斷：保留已顯示的內容並附上定稿清單", async () => {
    const f = full();
    const { engine, last } = setup(streaming([{ firstLine: f.firstLine }], new AIUnavailableError()));
    typed(Q)(engine);
    await flush();
    expect(last()!.source).toBe("unavailable");
    expect(last()!.content.firstLine).toBe(f.firstLine);
    expect(last()!.content.finalizedList).toHaveLength(1);
  });

  it("延遲量測：命中定稿答案時從問題結束到顯示的時間被記錄", async () => {
    let t = 1000;
    const events: EngineEvent[] = [];
    const engine = new LiveEngine({ ai: new FakeAI(), ctx, bank, emit: (e) => events.push(e), now: () => t });
    t = 1200;
    engine.onFinal("other", "請先簡單自我介紹。", 1000);
    await flush();
    const card = events.filter((e) => e.type === "card").pop() as Extract<EngineEvent, { type: "card" }>;
    expect(card.card.latencyFirstMs).toBe(200);
  });

  it("模型失敗時，已花掉的用量也會回報；每次呼叫只回報一次", async () => {
    const u = (outputTokens: number) => [{ model: "fake", inputTokens: 1, outputTokens }];
    const ai: AIProvider = Object.assign(Object.create(new FakeAI()), {
      liveFirstLine: async () => { throw new AIUnavailableError("x", u(1)); },
      liveCard: async () => { throw new AICallError("x", u(2)); },
      codeHint: async () => ({ data: { testing: "雜湊表", steps: [], complexity: "", edgeCases: [], talkTrack: "", confidence: "high" }, usage: u(3) }),
      codeSolution: async () => { throw new AICallError("x", u(4)); },
    });
    const { engine, events } = setup(ai);
    engine.typedQuestion("你最大的缺點是什麼？");
    await flush();
    await engine.codeProblemCard("Two Sum", "python");
    const out = events.flatMap((e) => (e.type === "usage" ? e.llm.map((x) => x.outputTokens) : [])).sort();
    expect(out).toEqual([1, 2, 3, 4]);
  });
});
