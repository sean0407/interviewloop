// 實測花費的本機帳本：每個服務累計到上限前就擋下來。
// 送出前先預扣預估金額，完成後改成實際金額；中途當掉時預扣會留著，不會漏帳。
// 只記服務、用途與估算金額，不含金鑰、履歷或逐字稿。檔案在 .local/（不提交）。
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { USD_TO_TWD } from "./pricing";

export const SPEND_CAP_TWD = 500; // 單一服務的實測花費上限
export const SPEND_STOP_TWD = 450; // 估算可能有誤差，提早停下來問
export const LEDGER_FILE = path.join(process.cwd(), ".local", "test-spend.json");

export type SpendEntry = { id: string; at: string; service: string; what: string; usd: number; pending?: boolean };

export class SpendCapError extends Error {}

const LOCK_WAIT_MS = 3000;

export class SpendLedger {
  constructor(private file = LEDGER_FILE) {}

  entries(): SpendEntry[] {
    if (!fs.existsSync(this.file)) return [];
    // 帳本壞掉時直接報錯：當成 0 元會讓上限失效
    const data: unknown = JSON.parse(fs.readFileSync(this.file, "utf8"));
    if (!Array.isArray(data) || data.some((e) => typeof e?.service !== "string" || !Number.isFinite(e?.usd))) throw new Error(`花費帳本格式不對：${this.file}`);
    return data as SpendEntry[];
  }

  totalTwd(service: string): number {
    return this.entries().reduce((a, e) => (e.service === service ? a + e.usd : a), 0) * USD_TO_TWD;
  }

  /** 呼叫付費服務之前預扣。加上這次會碰到停止線就丟錯，不送出請求。回傳這筆的識別碼 */
  reserve(service: string, what: string, estimateUsd: number): string {
    const after = () => this.totalTwd(service) + estimateUsd * USD_TO_TWD;
    return this.locked(() => {
      const total = after();
      if (!(estimateUsd >= 0) || !(total < SPEND_STOP_TWD)) {
        throw new SpendCapError(`${service} 累計估算會到 NT$${total.toFixed(1)}，碰到停止線 NT$${SPEND_STOP_TWD}（上限 NT$${SPEND_CAP_TWD}），先停下來問專案負責人`);
      }
      const id = randomUUID();
      this.save([...this.entries(), { id, at: new Date().toISOString(), service, what, usd: estimateUsd, pending: true }]);
      return id;
    });
  }

  /** 把預扣改成實際金額 */
  settle(id: string, usd: number) {
    if (!Number.isFinite(usd) || usd < 0) throw new Error(`花費金額不對：${usd}`);
    this.locked(() => {
      const list = this.entries();
      const e = list.find((x) => x.id === id);
      if (!e) throw new Error("帳本裡找不到這筆預扣");
      e.usd = usd;
      delete e.pending;
      this.save(list);
    });
  }

  private save(list: SpendEntry[]) {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
    fs.renameSync(tmp, this.file);
  }

  /** 網站、即時伺服器與指令是不同的程式，讀改寫要互斥。拿不到鎖就報錯，不冒險往下送 */
  private locked<T>(run: () => T): T {
    const lock = `${this.file}.lock`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        fs.mkdirSync(lock);
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        if (Date.now() > until) throw new Error(`花費帳本一直被鎖住。確定沒有其他程式在跑時，把 ${lock} 移到廢紙簍`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    try {
      return run();
    } finally {
      fs.rmdirSync(lock);
    }
  }
}
