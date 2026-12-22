// 語音合成介面與實作。依環境變數 TTS_PROVIDER（fake｜azure）切換。
// 假實作產生一段很短的提示音（WAV），讓語音模擬可以在沒有金鑰時操作。
import { providerName } from "../provider-env";
import { azureBillableChars } from "../pricing";
import { devLedger, guardTts } from "../spend-guard";

export type TtsVoice = "zh-female" | "zh-male" | "en-female" | "en-male";

/** chars 是計費字元數，不一定等於文字長度 */
export type TtsResult = { audio: Buffer; mime: string; chars: number; provider: string };

export interface TtsProvider {
  readonly name: string;
  synthesize(text: string, voice: TtsVoice): Promise<TtsResult>;
}

/** 產生 16-bit 單聲道 WAV：兩個短音，長度與文字長度無關，避免拖慢測試 */
export function fakeWav(durationMs = 400, freq = 660, sampleRate = 16000): Buffer {
  const n = Math.floor((durationMs / 1000) * sampleRate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, i / 400, (n - i) / 400);
    const f = i < n / 2 ? freq : freq * 1.25;
    data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * f * t) * 0.25 * env * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

export class FakeTts implements TtsProvider {
  readonly name = "fake";
  async synthesize(text: string): Promise<TtsResult> {
    return { audio: fakeWav(), mime: "audio/wav", chars: text.length, provider: "fake" };
  }
}

// Azure 神經語音。第一個 goal 沒有金鑰，從未實際連線過。
// 依官方文件：POST https://<region>.tts.speech.microsoft.com/cognitiveservices/v1，
// 標頭 Ocp-Apim-Subscription-Key、Content-Type: application/ssml+xml、X-Microsoft-OutputFormat。
const AZURE_VOICES: Record<TtsVoice, { name: string; lang: string }> = {
  "zh-female": { name: process.env.AZURE_TTS_VOICE_ZH_F || "zh-TW-HsiaoChenNeural", lang: "zh-TW" },
  "zh-male": { name: process.env.AZURE_TTS_VOICE_ZH_M || "zh-TW-YunJheNeural", lang: "zh-TW" },
  "en-female": { name: process.env.AZURE_TTS_VOICE_EN_F || "en-US-AvaNeural", lang: "en-US" },
  "en-male": { name: process.env.AZURE_TTS_VOICE_EN_M || "en-US-AndrewNeural", lang: "en-US" },
};

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

export class AzureTts implements TtsProvider {
  readonly name = "azure";
  constructor(
    private key = process.env.AZURE_SPEECH_KEY,
    region = process.env.AZURE_SPEECH_REGION || "eastasia",
    private endpoint = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
  ) {
    if (!key) throw new Error("AZURE_SPEECH_KEY 未設定");
  }
  async synthesize(text: string, voice: TtsVoice): Promise<TtsResult> {
    const v = AZURE_VOICES[voice];
    const ssml = `<speak version="1.0" xml:lang="${v.lang}"><voice name="${v.name}">${escapeXml(text)}</voice></speak>`;
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": this.key!,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        "User-Agent": "interview-practice-app",
      },
      body: ssml,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Azure 語音合成錯誤：${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), mime: "audio/mpeg", chars: azureBillableChars(text), provider: "azure" };
  }
}

export function getTts(name = providerName("TTS_PROVIDER")): TtsProvider {
  if (name.toLowerCase() !== "azure") return new FakeTts();
  const ledger = devLedger();
  return ledger ? guardTts(new AzureTts(), ledger) : new AzureTts();
}
