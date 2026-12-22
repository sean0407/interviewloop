// 即時場次的模型用量暫存：定期整批寫入；寫入失敗會保留到下一次，場次結算後才回來的用量直接補記。
// 每批有固定的識別碼，重送時資料庫只入帳一次。
import { randomUUID } from "node:crypto";
import type { LlmUsage } from "./pricing";

type Batch = { id: string; llm: LlmUsage[] };

export class UsageBuffer {
  private pending: LlmUsage[] = [];
  private failed: Batch[] = [];
  private settled = false;

  constructor(
    private write: (llm: LlmUsage[], batchId: string) => Promise<void>,
    /** 最後仍寫不進去時呼叫：要留下足夠重建的用量數字 */
    private onLost: (llm: LlmUsage[], e: Error) => void,
  ) {}

  add(llm: LlmUsage[]) {
    if (!llm.length) return;
    if (this.settled) void this.last({ id: randomUUID(), llm });
    else this.pending.push(...llm);
  }

  private take(): Batch[] {
    const out = this.failed.splice(0);
    if (this.pending.length) out.push({ id: randomUUID(), llm: this.pending.splice(0) });
    return out;
  }

  private last(b: Batch) {
    return this.write(b.llm, b.id).catch((e) => this.onLost(b.llm, e as Error));
  }

  async flush() {
    for (const b of this.take()) {
      try {
        await this.write(b.llm, b.id);
      } catch {
        if (this.settled) await this.last(b); // 寫入途中場次已結算，不會再有下一次整批寫入
        else this.failed.push(b);
      }
    }
  }

  /** 場次結算：寫入剩下的用量，之後新增的改為直接寫入 */
  async settle() {
    this.settled = true;
    for (const b of this.take()) await this.last(b);
  }
}
