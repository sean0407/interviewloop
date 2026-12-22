import { describe, expect, it } from "vitest";
import { latencyStat, percentile, summarizeLatency } from "@/core/latency";

describe("延遲統計", () => {
  it("最近排名法的百分位", () => {
    const v = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);
    expect(percentile(v, 0.5)).toBe(1000);
    expect(percentile(v, 0.95)).toBe(1900);
    expect(percentile([], 0.5)).toBeNull();
    expect(latencyStat([300, 100, 200])).toEqual({ n: 3, p50: 200, p95: 300, max: 300 });
  });
  it("對照 PRD 6.4、6.8 的目標，定稿與當場生成分開判斷", () => {
    const rows = [
      ...[800, 900, 950].map((value) => ({ name: "card_first_ms", value, meta: { source: "finalized" } })),
      ...[1500, 1800, 3900].map((value) => ({ name: "card_first_ms", value, meta: { source: "generated" } })),
      ...[1200, 4000].map((value) => ({ name: "mock_voice_reply_ms", value })),
    ];
    const s = Object.fromEntries(summarizeLatency(rows).map((r) => [r.key, r]));
    expect(s.live_finalized.ok).toBe(true);
    expect(s.live_generated.stat.p50).toBe(1800);
    expect(s.live_generated.ok).toBe(true);
    expect(s.mock_voice.ok).toBe(false); // 第 95 百分位 4 秒超過 3 秒
    expect(s.mock_turn.ok).toBeNull();
  });
});
