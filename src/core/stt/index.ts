// 依環境變數 STT_PROVIDER（fake｜deepgram｜speechmatics）選擇語音辨識服務。
import { providerName } from "../provider-env";
import type { SttProvider } from "./types";
import { FakeStt } from "./fake";
import { DeepgramStt } from "./deepgram";
import { SpeechmaticsStt } from "./speechmatics";
import { devLedger, guardStt } from "../spend-guard";

function guard(stt: SttProvider): SttProvider {
  const ledger = devLedger();
  return ledger ? guardStt(stt, ledger) : stt;
}

export function getStt(name = providerName("STT_PROVIDER")): SttProvider {
  switch (name.toLowerCase()) {
    case "deepgram":
      return guard(new DeepgramStt());
    case "speechmatics":
      return guard(new SpeechmaticsStt());
    default:
      return new FakeStt();
  }
}

export * from "./types";
