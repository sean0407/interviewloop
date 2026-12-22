import { describe, expect, it } from "vitest";
import { detectQuestion } from "../../src/core/detector";

describe("問題偵測", () => {
  const questions = [
    "請先簡單自我介紹。",
    "你為什麼想離開上一份工作？",
    "可以分享一次你處理衝突的經驗嗎",
    "說說你在專案中扮演的角色",
    "你覺得自己最大的缺點是什麼",
    "Tell me about yourself.",
    "Why do you want to join our company?",
    "Can you walk me through your resume?",
    "那你在這個專案裡具體負責哪一部分？",
    "這個 API 的 latency 你們怎麼量的？",
  ];
  it.each(questions)("偵測為問題：%s", (q) => {
    expect(detectQuestion(q).isQuestion).toBe(true);
  });

  const notQuestions = ["聽得到我嗎？", "你好", "好，謝謝。", "Can you hear me?", "我們公司成立於二十年前。", "嗯", "OK", "接下來我介紹一下我們團隊。"];
  it.each(notQuestions)("不是問題或屬於閒聊：%s", (q) => {
    expect(detectQuestion(q).isQuestion).toBe(false);
  });

  it("辨認追問", () => {
    expect(detectQuestion("那你在這個專案裡具體負責哪一部分？").isFollowUp).toBe(true);
    expect(detectQuestion("You mentioned that project, what was your role?").isFollowUp).toBe(true);
    expect(detectQuestion("請先簡單自我介紹。").isFollowUp).toBe(false);
  });
});
