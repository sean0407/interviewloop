// 建立語音辨識服務。用哪一家由 choice.ts 的 resolveStt 決定（管理頁的選擇優先）。
import { providerName } from "../provider-env";
import type { SttProvider } from "./types";
import { FakeStt } from "./fake";
import { DeepgramStt } from "./deepgram";
import { OpenAiStt } from "./openai";
import { devLedger, guardStt } from "../spend-guard";

function guard(stt: SttProvider): SttProvider {
  const ledger = devLedger();
  return ledger ? guardStt(stt, ledger) : stt;
}

export function getStt(name = providerName("STT_PROVIDER")): SttProvider {
  switch (name.toLowerCase()) {
    case "deepgram":
      return guard(new DeepgramStt());
    case "openai":
      return guard(new OpenAiStt());
    default:
      return new FakeStt();
  }
}

export * from "./types";
export { resolveStt } from "./choice";
