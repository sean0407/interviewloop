// 即時協助的計費時鐘：以實際時間（主控端連線中的時間）計算，不是每 15 秒取樣一次。
// - 主控端連線時開始計時、全部斷線時停止，斷線前的時間不會漏掉；
// - 每次結算取出整秒，餘數留到下一次；場次結束時不足一秒的部分算一秒。

export class BillingClock {
  private since: number | null = null;
  private pendingMs = 0;

  /** 主控端（從 0 個變成至少 1 個）連上 */
  start(now: number) {
    if (this.since == null) this.since = now;
  }

  /** 主控端全部斷線 */
  stop(now: number) {
    if (this.since != null) {
      this.pendingMs += Math.max(0, now - this.since);
      this.since = null;
    }
  }

  get running(): boolean {
    return this.since != null;
  }

  /** 取出到目前為止累積的整秒數 */
  take(now: number): number {
    if (this.since != null) {
      this.pendingMs += Math.max(0, now - this.since);
      this.since = now;
    }
    const sec = Math.floor(this.pendingMs / 1000);
    this.pendingMs -= sec * 1000;
    return sec;
  }

  /** 取出的秒數沒有寫進資料庫（例如資料庫暫時出錯）：放回去，下一次再結算 */
  refund(sec: number) {
    if (sec > 0) this.pendingMs += sec * 1000;
  }

  /** 場次結束：取出剩下的時間（不足一秒算一秒），之後不再計時 */
  takeFinal(now: number): number {
    const sec = this.take(now);
    const extra = this.pendingMs > 0 ? 1 : 0;
    this.pendingMs = 0;
    this.since = null;
    return sec + extra;
  }
}

/** 指令頻率上限：同一種指令在一段時間內最多幾次（滑動視窗）；沒有設定的指令不限 */
export class Throttle {
  private hits = new Map<string, number[]>();
  constructor(private readonly limits: Record<string, { max: number; windowMs: number }>) {}

  /** 回傳是否允許這次操作 */
  allow(key: string, now: number): boolean {
    const lim = this.limits[key];
    if (!lim) return true;
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < lim.windowMs);
    if (recent.length >= lim.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

/** 音訊流量上限：每個聲道每秒最多 maxBytes（16 kHz、16-bit 單聲道即時是每秒 32,000 位元組） */
export class AudioBudget {
  private win = new Map<string, { start: number; bytes: number }>();
  constructor(private readonly maxBytesPerSec: number) {}

  allow(channel: string, bytes: number, now: number): boolean {
    const w = this.win.get(channel);
    if (!w || now - w.start >= 1000) {
      this.win.set(channel, { start: now, bytes });
      return bytes <= this.maxBytesPerSec;
    }
    w.bytes += bytes;
    return w.bytes <= this.maxBytesPerSec;
  }
}
