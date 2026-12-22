// 延遲統計與 PRD 目標對照。量測點：
// - card_first_ms（即時伺服器）：對方那句話的最終辨識結果到達 → 提示卡第一行送出。對應 PRD 6.8「面試官問完到提示卡第一行」。
//   命中定稿答案的卡片另外以 1 秒目標判斷（PRD 6.8）。
// - mock_voice_reply_ms（瀏覽器）：使用者按「回答完畢」或放開空白鍵 → 面試官語音開始播放（audio 的 playing 事件）。對應 PRD 6.4。
// - mock_turn_ms（伺服器）：模擬面試每一輪從收到回答到回傳面試官回應（含語音合成）。PRD 沒有單獨目標，作為 mock_voice_reply_ms 的拆解。
// 假實作下的數字只代表程式本身的處理時間，真實服務的延遲要在第二個 goal 實測。

export type LatencyStat = { n: number; p50: number | null; p95: number | null; max: number | null };

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  // 最近排名法：第 ceil(p×n) 個值
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1];
}

export function latencyStat(values: number[]): LatencyStat {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return { n: v.length, p50: percentile(v, 0.5), p95: percentile(v, 0.95), max: v.length ? v[v.length - 1] : null };
}

export type LatencyTarget = { key: string; metric: string; label: string; prd: string; p50: number | null; p95: number | null; filter?: (meta: Record<string, unknown>) => boolean };

export const LATENCY_TARGETS: LatencyTarget[] = [
  { key: "live_generated", metric: "card_first_ms", label: "即時協助：問完到提示卡第一行（當場生成）", prd: "6.8", p50: 2000, p95: 4000, filter: (m) => m.source !== "finalized" },
  { key: "live_finalized", metric: "card_first_ms", label: "即時協助：命中定稿答案", prd: "6.8", p50: 1000, p95: 1000, filter: (m) => m.source === "finalized" },
  { key: "mock_voice", metric: "mock_voice_reply_ms", label: "語音模擬：停止說話到聽到面試官第一個音", prd: "6.4", p50: 1500, p95: 3000 },
  { key: "mock_turn", metric: "mock_turn_ms", label: "模擬面試：伺服器處理每一輪（參考）", prd: "—", p50: null, p95: null },
];

export function meetsTarget(stat: LatencyStat, t: LatencyTarget): boolean | null {
  if (stat.n === 0 || (t.p50 == null && t.p95 == null)) return null;
  return (t.p50 == null || (stat.p50 ?? Infinity) <= t.p50) && (t.p95 == null || (stat.p95 ?? Infinity) <= t.p95);
}

export function summarizeLatency(rows: { name: string; value: number; meta?: Record<string, unknown> | null }[]) {
  return LATENCY_TARGETS.map((t) => {
    const vals = rows.filter((r) => r.name === t.metric && (!t.filter || t.filter(r.meta ?? {}))).map((r) => Number(r.value));
    const stat = latencyStat(vals);
    return { ...t, stat, ok: meetsTarget(stat, t) };
  });
}
