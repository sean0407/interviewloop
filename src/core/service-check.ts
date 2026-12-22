// 各服務的連線測試：送一次最小的真實請求，確認金鑰、網址與回應格式都對。
// 端點都可以換成本機假伺服器，所以測試不連外、不花錢。
import { ClaudeAI } from "./ai/claude";
import { usageFromError, type LiveCardInput } from "./ai/provider";
import { azureBillableChars, type Usage } from "./pricing";
import { DeepgramStt } from "./stt/deepgram";
import { SpeechmaticsStt } from "./stt/speechmatics";
import { SAMPLE_RATE, type SttProvider } from "./stt/types";
import { AzureTts } from "./tts";

export type CheckResult = { ok: boolean; detail: string; usage: Partial<Usage> };

/** 每項連線測試的費用上限估計（美元），用來在送出前檢查累計上限 */
export const CHECK_ESTIMATE_USD: Record<"claude" | "deepgram" | "speechmatics" | "azure", number> = { claude: 0.03, deepgram: 0.005, speechmatics: 0.01, azure: 0.002 };


const SAMPLE: LiveCardInput = {
  ctx: { company: "虛構科技", title: "後端工程師", category: "tech", language: "zh", resumeText: "陳測試，後端工程師，2021–2024 任職於虛構科技，負責訂單系統。", jdText: "負責後端服務開發與維運。", finalizedAnswers: [] },
  question: "請簡單介紹你負責過的系統。",
  previous: [],
  isFollowUp: false,
};

/** 快速模型一次、主要模型逐句串流一次 */
export async function checkClaude(apiKey: string, baseURL?: string): Promise<CheckResult> {
  const ai = new ClaudeAI(apiKey, baseURL);
  const usage: Usage["llm"] = [];
  try {
    let t = Date.now();
    usage.push(...(await ai.liveFirstLine(SAMPLE)).usage);
    const fastMs = Date.now() - t;
    t = Date.now();
    let firstMs: number | null = null;
    const full = await ai.liveCard(SAMPLE, (p) => {
      if (p.firstLine) firstMs ??= Date.now() - t;
    });
    usage.push(...full.usage);
    if (firstMs == null) return { ok: false, detail: "有回應，但沒有逐句串流", usage: { llm: usage } };
    return { ok: true, detail: `快速模型 ${fastMs} 毫秒；串流第一行 ${firstMs} 毫秒、整張卡 ${Date.now() - t} 毫秒`, usage: { llm: usage } };
  } catch (e) {
    return { ok: false, detail: (e as Error).message, usage: { llm: [...usage, ...usageFromError(e)] } };
  }
}

/** 取出 WAV 檔裡的聲音資料（data 區塊不一定緊接在檔頭後面） */
export function wavPcm(wav: Buffer): Buffer {
  for (let at = 12; at + 8 <= wav.length; ) {
    const size = wav.readUInt32LE(at + 4);
    if (wav.toString("latin1", at, at + 4) === "data") return wav.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error("WAV 檔裡沒有聲音資料");
}

const CHUNK_MS = 100;

/** 以即時速度送一段語音，等定稿文字回來 */
export async function checkStt(stt: SttProvider, pcm: Buffer, timeoutMs = 20_000, chunkEveryMs = CHUNK_MS): Promise<CheckResult> {
  const chunk = (SAMPLE_RATE * 2 * CHUNK_MS) / 1000;
  // 尾端補 2 秒靜音，讓服務判斷一句話說完
  const audio = Buffer.concat([pcm, Buffer.alloc(SAMPLE_RATE * 2 * 2)]);
  const t0 = Date.now();
  let timer: NodeJS.Timeout | undefined;
  let feed: NodeJS.Timeout | undefined;
  let stream: ReturnType<SttProvider["open"]> | undefined;
  const result = await new Promise<{ ok: boolean; detail: string }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, detail: `${timeoutMs / 1000} 秒內沒有收到辨識結果` }), timeoutMs);
    stream = stt.open({
      language: "zh",
      channel: "other",
      handlers: {
        onFinal: (r) => resolve({ ok: true, detail: `辨識結果「${r.text}」，開始送出後 ${Date.now() - t0} 毫秒` }),
        onError: (e) => resolve({ ok: false, detail: e.message }),
      },
    });
    let at = 0;
    feed = setInterval(() => {
      if (at >= audio.length) return clearInterval(feed);
      stream!.write(audio.subarray(at, at + chunk));
      at += chunk;
    }, chunkEveryMs);
  }).finally(() => {
    clearTimeout(timer);
    clearInterval(feed);
    stream?.close();
  });
  return { ...result, usage: { stt: [{ provider: stt.ratesKey, seconds: stream?.audioSeconds ?? 0 }] } };
}

export const deepgramFor = (key: string, url?: string) => new DeepgramStt(key, url);
export const speechmaticsFor = (key: string, url?: string) => new SpeechmaticsStt(key, url);

export async function checkAzure(key: string, region: string, endpoint?: string): Promise<CheckResult> {
  const text = "你好，我們開始吧。";
  try {
    const t = Date.now();
    const r = await new AzureTts(key, region, endpoint).synthesize(text, "zh-female");
    const ok = r.audio.length > 1000;
    return { ok, detail: ok ? `收到 ${Math.round(r.audio.length / 1024)} KB 聲音，${Date.now() - t} 毫秒` : "有回應，但聲音是空的", usage: { tts: [{ provider: r.provider, chars: r.chars }] } };
  } catch (e) {
    return { ok: false, detail: (e as Error).message, usage: { tts: [{ provider: "azure", chars: azureBillableChars(text) }] } };
  }
}

/** Google 登入：確認本機 Supabase 已啟用，且會導向 Google。實際登入要由本人用自己的帳號走一次 */
export async function checkGoogle(supabaseUrl: string, anonKey: string, clientId: string): Promise<CheckResult> {
  try {
    const s = await fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: anonKey }, signal: AbortSignal.timeout(5000) });
    if (!s.ok) return { ok: false, detail: `讀不到 Supabase 登入設定（${s.status}）`, usage: {} };
    const settings = (await s.json()) as { external?: { google?: boolean } };
    if (!settings.external?.google) return { ok: false, detail: "Supabase 還沒啟用 Google：把 supabase/config.jsonc 的 auth.external.google.enabled 改成 true 後重新啟動", usage: {} };
    const r = await fetch(`${supabaseUrl}/auth/v1/authorize?provider=google`, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    const to = r.headers.get("location");
    const url = to ? new URL(to) : null;
    if (url?.hostname !== "accounts.google.com") return { ok: false, detail: "沒有導向 Google 的登入頁", usage: {} };
    if (url.searchParams.get("client_id") !== clientId) return { ok: false, detail: "Supabase 用的 Client ID 和 .env.local 不同，請重新啟動 Supabase", usage: {} };
    return { ok: true, detail: "設定正確，會導向 Google；還要你用自己的帳號實際登入一次", usage: {} };
  } catch (e) {
    return { ok: false, detail: (e as Error).message, usage: {} };
  }
}
