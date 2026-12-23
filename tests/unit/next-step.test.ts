import { describe, expect, it } from "vitest";
import { nextStep, sortJobs } from "../../src/core/next-step";

describe("下一步", () => {
  const p = { total: 20, finalized: 3, mocks: 1, days: 5 };
  it("依進度給一件最該做的事", () => {
    expect(nextStep({ ...p, total: 0, finalized: 0, mocks: 0 })).toBe("questions");
    expect(nextStep({ ...p, finalized: 0 })).toBe("answers");
    expect(nextStep({ ...p, mocks: 0 })).toBe("mock");
    expect(nextStep(p)).toBe("live");
    expect(nextStep({ ...p, finalized: 0, mocks: 0, days: 0 })).toBe("live");
    expect(nextStep({ ...p, days: -1 })).toBe("review");
    expect(nextStep({ ...p, days: null })).toBe("live");
  });
  it("最近要面試的排最前，已過的排最後", () => {
    const now = new Date("2026-12-23T09:00:00+08:00").getTime();
    const jobs = ["2026-12-01", null, "2027-01-06", "2026-12-28", "2026-12-20"].map((interview_date) => ({ interview_date }));
    expect(sortJobs(jobs, now).map((j) => j.interview_date)).toEqual(["2026-12-28", "2027-01-06", null, "2026-12-20", "2026-12-01"]);
  });
});
