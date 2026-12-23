// 每個職缺現在最該做的一件事。首頁與準備頁共用，讓使用者不用自己判斷下一步。
import { daysUntil } from "./dates";

export type JobProgress = { total: number; finalized: number; mocks: number; days: number | null };
export type NextStep = "questions" | "answers" | "mock" | "live" | "review";

/** 還沒有題目 → 先準備題目；一題都沒定稿 → 定稿；沒練過 → 模擬面試；面試日已過 → 看紀錄；其他 → 開始面試 */
export function nextStep(p: JobProgress): NextStep {
  if (p.days != null && p.days < 0) return "review";
  if (p.days === 0 && p.total > 0) return "live";
  if (!p.total) return "questions";
  if (!p.finalized) return "answers";
  if (!p.mocks) return "mock";
  return "live";
}

/** 最近要面試的排最前面；沒有日期的依建立順序；已過的排最後 */
export function sortJobs<T extends { interview_date: string | null }>(jobs: T[], now = Date.now()): T[] {
  const rank = (j: T) => {
    if (!j.interview_date) return [1, 0];
    const d = daysUntil(j.interview_date, now);
    return d < 0 ? [2, -d] : [0, d];
  };
  return [...jobs].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] - y[0] || x[1] - y[1];
  });
}
