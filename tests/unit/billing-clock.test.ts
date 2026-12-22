import { describe, expect, it } from "vitest";
import { AudioBudget, BillingClock, Throttle } from "@/core/billing-clock";

describe("計費時鐘：以主控端實際連線時間計費", () => {
  it("不到一個計時週期就結束也會計費（不足一秒算一秒）", () => {
    const c = new BillingClock();
    c.start(0);
    expect(c.takeFinal(4_200)).toBe(5);
  });

  it("每次結算取整秒、餘數留到下次", () => {
    const c = new BillingClock();
    c.start(0);
    expect(c.take(15_400)).toBe(15);
    expect(c.take(30_900)).toBe(15);
    expect(c.takeFinal(31_000)).toBe(1);
  });

  it("斷線前的時間不會漏掉；斷線期間不計費；重連後繼續", () => {
    const c = new BillingClock();
    c.start(0);
    c.stop(14_000); // 在下一次結算前斷線
    expect(c.running).toBe(false);
    expect(c.take(300_000)).toBe(14);
    c.start(300_000);
    c.start(301_000); // 第二個主控端連上不會重設起點
    expect(c.take(310_000)).toBe(10);
  });

  it("取出的秒數沒寫進資料庫時放回去，下一次或結束時一起結算，不漏也不重複", () => {
    const c = new BillingClock();
    c.start(0);
    const a = c.take(15_000);
    c.refund(a); // 寫入失敗或場次已在別處結束
    expect(c.take(30_000)).toBe(30);
    c.refund(30);
    expect(c.takeFinal(30_500)).toBe(31);
  });
});

describe("指令節流與音訊流量上限", () => {
  it("同一種指令在一段時間內有次數上限，不同指令各自計算，沒有設定的不限", () => {
    const t = new Throttle({ typed_question: { max: 2, windowMs: 60_000 }, code_problem: { max: 1, windowMs: 60_000 } });
    expect(t.allow("typed_question", 0)).toBe(true);
    expect(t.allow("typed_question", 100)).toBe(true);
    expect(t.allow("typed_question", 200)).toBe(false);
    expect(t.allow("code_problem", 200)).toBe(true);
    expect(t.allow("code_problem", 300)).toBe(false);
    expect(t.allow("typed_question", 60_001)).toBe(true); // 第一次已經滑出視窗
    expect(t.allow("pause", 1)).toBe(true);
    expect(t.allow("pause", 2)).toBe(true);
  });

  it("每聲道每秒超過上限的音訊被丟掉，下一秒重新計算", () => {
    const a = new AudioBudget(64_000);
    expect(a.allow("other", 32_000, 0)).toBe(true);
    expect(a.allow("other", 32_000, 500)).toBe(true);
    expect(a.allow("other", 1, 900)).toBe(false);
    expect(a.allow("self", 32_000, 900)).toBe(true);
    expect(a.allow("other", 32_000, 1000)).toBe(true);
  });
});
