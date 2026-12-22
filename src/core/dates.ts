/** 距離某個日期（台北時間當天 0 點）還有幾天；今天是 0，過去是負數 */
export function daysUntil(date: string, now: number = Date.now()): number {
  return Math.ceil((new Date(`${date}T00:00:00+08:00`).getTime() - now) / 86_400_000);
}
