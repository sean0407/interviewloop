import { describe, expect, it } from "vitest";
import { parsePartialJson, settledSentences } from "../../src/core/ai/partial-json";

describe("未完成 JSON 的解析", () => {
  it("產生中的字串只保留說完的句子，結束的字串照原樣", () => {
    expect(parsePartialJson('{"firstLine":"先說結論。再說做')).toEqual({ firstLine: "先說結論。" });
    expect(parsePartialJson('{"firstLine":"先說結論')).toEqual({});
    expect(parsePartialJson('{"firstLine":"沒有句號","points":["第一點","第二')).toEqual({ firstLine: "沒有句號", points: ["第一點"] });
  });

  it("數字與小數不會切一半就送出", () => {
    expect(parsePartialJson('{"full":"We cut errors from 2.')).toEqual({});
    expect(settledSentences("We did it. Then latency fell to 2.")).toBe("We did it.");
    expect(parsePartialJson('{"n":12')).toEqual({});
    expect(parsePartialJson('{"isKnowledge":tru')).toEqual({});
  });

  it("任何切點都不會丟錯，也不會多出原文沒有的內容", () => {
    const src = { isKnowledge: false, confidence: null, firstLine: '他說 "可以" 嗎？\n好的。C:\\', points: ["a\\b", "雪☃與😀。", ""], glossary: [{ term: "x", zh: "甲" }], n: -1.5 };
    for (const json of [JSON.stringify(src), JSON.stringify(src).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)]) {
      for (let i = 0; i <= json.length; i++) {
        const p = parsePartialJson(json.slice(0, i)) as typeof src;
        if (p.firstLine) expect(src.firstLine.replace(/\n/g, "").startsWith(p.firstLine.replace(/\n/g, ""))).toBe(true);
        for (const [k, v] of (p.points ?? []).entries()) expect(src.points[k].startsWith(v)).toBe(true);
      }
      expect(parsePartialJson(json)).toEqual(src);
    }
  });
});
