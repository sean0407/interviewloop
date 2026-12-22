// 開發期間的花費保護：真實服務的每次呼叫都先在本機帳本預扣，碰到停止線就不送出。
// 正式環境不使用本機帳本，由資料庫的每月花費上限把關。
import { AICallError, AIUnavailableError, usageFromError, type AIProvider } from "./ai/provider";
import { azureBillableChars, estimateCost, STT_RATES, TTS_RATES, type Usage } from "./pricing";
import { SpendCapError, SpendLedger } from "./spend-ledger";
import type { SttProvider, SttStream } from "./stt/types";
import type { TtsProvider } from "./tts";
import type { VisionProvider } from "./vision";

export function devLedger(): SpendLedger | null {
  return process.env.NODE_ENV === "production" ? null : new SpendLedger();
}

/** 帳本用的金額：語音辨識一律用原價，促銷價可能隨時結束 */
export function usageUsd(u: Partial<Usage>): number {
  const stt = (u.stt ?? []).reduce((a, x) => a + (x.seconds / 60) * (STT_RATES[x.provider]?.regularPerMinute ?? STT_RATES[x.provider]?.perMinute ?? 0), 0);
  return estimateCost({ llm: u.llm ?? [], stt: [], tts: u.tts ?? [] }).total + stt;
}

/** 改成實際金額。改不了時預扣留著（偏高估），不讓已經付費的結果作廢 */
function settle(ledger: SpendLedger, id: string, usd: number) {
  try {
    ledger.settle(id, usd);
  } catch (e) {
    console.error("[spend]", (e as Error).message);
  }
}

/** 各工作單次最貴大約多少（輸入＋寫到輸出上限），美元 */
const AI_ESTIMATE_USD: Partial<Record<keyof AIProvider, number>> = { liveFirstLine: 0.005, mockTurn: 0.01, generateBank: 0.25, report: 0.15 };
const AI_DEFAULT_USD = 0.08;

async function guarded<T extends { usage: Usage["llm"] }>(ledger: SpendLedger, what: string, estimate: number, call: () => Promise<T>): Promise<T> {
  let id: string;
  try {
    id = ledger.reserve("claude", what, estimate);
  } catch (e) {
    throw e instanceof SpendCapError ? new AIUnavailableError(e.message) : e;
  }
  try {
    const r = await call();
    settle(ledger, id, usageUsd({ llm: r.usage }));
    return r;
  } catch (e) {
    if (e instanceof AICallError) {
      const usd = usageUsd({ llm: usageFromError(e) });
      // 斷線或逾時的用量是粗估的，保守取較大值；沒有用量代表服務拒絕了請求，不計費
      settle(ledger, id, e instanceof AIUnavailableError && usd > 0 ? Math.max(usd, estimate) : usd);
    }
    throw e; // 其他不明錯誤：預扣留著
  }
}

export function guardAI(ai: AIProvider, ledger: SpendLedger): AIProvider {
  return new Proxy(ai, {
    get(target, key) {
      const v = Reflect.get(target, key, target);
      if (typeof v !== "function") return v;
      const what = String(key) as keyof AIProvider;
      return (...args: unknown[]) => guarded(ledger, what, AI_ESTIMATE_USD[what] ?? AI_DEFAULT_USD, () => v.apply(target, args));
    },
  });
}

export function guardVision(v: VisionProvider, ledger: SpendLedger): VisionProvider {
  return { name: v.name, readProblem: (image, mime) => guarded(ledger, "readProblem", AI_DEFAULT_USD, () => v.readProblem(image, mime)) };
}

export function guardTts(tts: TtsProvider, ledger: SpendLedger): TtsProvider {
  return {
    name: tts.name,
    async synthesize(text, voice) {
      const id = ledger.reserve(tts.name, "synthesize", (azureBillableChars(text) / 1_000_000) * (TTS_RATES[tts.name]?.perMillionChars ?? 0));
      const r = await tts.synthesize(text, voice);
      settle(ledger, id, usageUsd({ tts: [{ provider: r.provider, chars: r.chars }] }));
      return r;
    },
  };
}

const STT_BLOCK_SEC = 300;

/** 語音辨識是長時間串流：每 5 分鐘預扣一段，扣不到就停止送出並回報錯誤 */
export function guardStt(stt: SttProvider, ledger: SpendLedger): SttProvider {
  return {
    name: stt.name,
    ratesKey: (language) => stt.ratesKey(language),
    open(opts) {
      const cost = (seconds: number) => usageUsd({ stt: [{ provider: stt.ratesKey(opts.language), seconds }] });
      const blocks: string[] = [];
      let stopped = false;
      const reserve = () => {
        try {
          blocks.push(ledger.reserve(stt.name, `stt_${opts.channel}`, cost(STT_BLOCK_SEC)));
          return true;
        } catch (e) {
          stopped = true;
          // 等 open() 或 write() 先回傳，呼叫端才收得掉這條串流
          queueMicrotask(() => opts.handlers.onError(e as Error));
          return false;
        }
      };
      const inner: SttStream | null = reserve() ? stt.open(opts) : null;
      let settled = false;
      return {
        get drained() {
          return inner?.drained;
        },
        get audioSeconds() {
          return inner?.audioSeconds ?? 0;
        },
        write(pcm) {
          if (!inner || stopped) return;
          if (inner.audioSeconds >= blocks.length * STT_BLOCK_SEC && !reserve()) return;
          inner.write(pcm);
        },
        close() {
          inner?.close();
          if (settled || !inner) return;
          settled = true;
          const done = () => {
            const total = inner.audioSeconds;
            blocks.forEach((id, i) => settle(ledger, id, cost(Math.min(STT_BLOCK_SEC, Math.max(0, total - i * STT_BLOCK_SEC)))));
          };
          if (inner.drained) void inner.drained.then(done);
          else done();
        },
      };
    },
  };
}
