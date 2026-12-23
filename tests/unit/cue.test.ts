import { describe, expect, it } from "vitest";
import { cueFromAnswer, cueSize, splitCue } from "../../src/core/cue";

describe("面試中大字的排版", () => {
  it("標出最後一個子句；只有一句時整句標出", () => {
    expect(splitCue("我把訂單系統的回應時間，從 800ms 降到 250ms。")).toEqual(["我把訂單系統的回應時間，", "從 800ms 降到 250ms。"]);
    expect(splitCue("我是後端工程師。")).toEqual(["", "我是後端工程師。"]);
  });
  it("數字裡的逗號不切開；太短的結尾往前併；拼回來和原文一樣", () => {
    expect(splitCue("I served 1,200,000 users, and cut latency by 60%.")).toEqual(["I served 1,200,000 users,", " and cut latency by 60%."]);
    expect(splitCue("我負責查詢與索引的重新設計，對。")).toEqual(["", "我負責查詢與索引的重新設計，對。"]);
    for (const t of ["", "，", "a, b, c", "甲：乙；丙，丁戊己庚辛。"]) expect(splitCue(t).join("")).toBe(t);
  });
  it("越長字越小", () => {
    expect(cueSize("短句")).toBe("short");
    expect(cueSize("我".repeat(40))).toBe("mid");
    expect(cueSize("我".repeat(80))).toBe("long");
  });
  it("沒有重點時用答案後面的句子", () => {
    expect(cueFromAnswer("第一句。第二句。第三句。", [])).toEqual({ firstLine: "第一句。", points: ["第二句。", "第三句。"] });
    expect(cueFromAnswer("第一句。第二句。", ["重點"]).points).toEqual(["重點"]);
  });
});
