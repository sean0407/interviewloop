import { describe, expect, it } from "vitest";
import { bareQuestion } from "@/core/bare-question";

describe("只留下題目本身", () => {
  it.each([
    ["你好，謝謝你今天來面試，我們開始吧。你為什麼想應徵這個職位？", "你為什麼想應徵這個職位？"],
    ["好，謝謝。下一題：你最有成就感的專案是什麼？", "你最有成就感的專案是什麼？"],
    ["Hi, thanks for coming in today. Let's begin. Tell me about yourself.", "Tell me about yourself."],
    ["Thanks. Next question: Why do you want to work here?", "Why do you want to work here?"],
    ["OK, tell me about your experience with Node.js and React.", "Tell me about your experience with Node.js and React."],
    ["Great, walk me through how you got a 3.5x speedup?", "Walk me through how you got a 3.5x speedup?"],
    ["Okay, how would you design a v2.0 API?", "How would you design a v2.0 API?"],
    ["Great, tell me about a project you led. What was your role?", "Tell me about a project you led. What was your role?"],
  ])("%s", (a, b) => expect(bareQuestion(a)).toBe(b));
  it.each(["你好像換過很多工作，為什麼？", "好的程式碼應該長什麼樣子？", "謝謝你的說明對團隊有什麼幫助？", "請先簡單自我介紹。", "開始寫程式前你會先做什麼？", "你好，"])("本來就是題目的不動：%s", (q) => expect(bareQuestion(q)).toBe(q));
});
