// 預錄音訊的測試替身：在瀏覽器的裝置層（getUserMedia / getDisplayMedia / enumerateDevices）注入預先產生的聲音，
// App 自己的擷取、降頻（AudioWorklet）、音量指示、送往伺服器與語音辨識整條路徑照常執行。
// 為什麼不用 Chrome 的假裝置旗標：在 macOS 上 Chrome 取得麥克風前會先向系統要權限，自動化環境不能代為核准。
//
// 聲音樣式：
// - room：安靜房間的底噪，音量足以讓設備測試判定「收得到聲音」，但低於語音辨識的說話門檻，所以不會產生逐字稿。
// - speech：每隔幾秒一段說話音量的聲音，用來驗證「擷取 → 語音辨識 → 逐字稿 → 提示卡」整條管線。
import type { Page } from "@playwright/test";

export type Pattern = "room" | "speech";

export async function installFakeMedia(page: Page, opts: { other: Pattern; self: Pattern; tab?: Pattern }) {
  await page.addInitScript((o) => {
    const RATE = 48000;
    function rng(seed: number) {
      return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 2 ** 32;
      };
    }
    function samples(p: string, seed: number): Float32Array {
      const r = rng(seed);
      const out: number[] = [];
      const noise = (sec: number, rms: number) => {
        const a = rms * Math.sqrt(3);
        for (let i = 0; i < sec * RATE; i++) out.push((r() * 2 - 1) * a);
      };
      if (p === "room") noise(4, 0.008);
      else {
        noise(1.5, 0.001);
        noise(1.2, 0.15);
        noise(1.8, 0.001);
      }
      return Float32Array.from(out);
    }
    const DEVICES = [
      { deviceId: "fake-other", label: "測試音源：對方（預錄）", pattern: o.other, seed: 7 },
      { deviceId: "fake-self", label: "測試麥克風：自己（預錄）", pattern: o.self, seed: 11 },
    ];
    let ctx: AudioContext | null = null;
    function streamFor(pattern: string, seed: number): MediaStream {
      ctx = ctx ?? new AudioContext({ sampleRate: RATE });
      void ctx.resume();
      const data = samples(pattern, seed);
      const buf = ctx.createBuffer(1, data.length, RATE);
      buf.getChannelData(0).set(data);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      src.start();
      return dest.stream;
    }
    const md = navigator.mediaDevices;
    md.enumerateDevices = async () =>
      DEVICES.map((d) => ({ deviceId: d.deviceId, groupId: "fake", kind: "audioinput", label: d.label, toJSON() { return this; } }) as MediaDeviceInfo);
    md.getUserMedia = async (c?: MediaStreamConstraints) => {
      const a = c?.audio;
      const want = typeof a === "object" && a && "deviceId" in a ? (a.deviceId as { exact?: string } | string | undefined) : undefined;
      const id = typeof want === "string" ? want : want?.exact;
      const d = DEVICES.find((x) => x.deviceId === id) ?? DEVICES[1];
      (window as unknown as { __fakeMediaCalls: string[] }).__fakeMediaCalls = [...((window as unknown as { __fakeMediaCalls?: string[] }).__fakeMediaCalls ?? []), `gum:${d.deviceId}`];
      return streamFor(d.pattern, d.seed);
    };
    md.getDisplayMedia = async () => {
      const s = streamFor(o.tab ?? "room", 13);
      const canvas = document.createElement("canvas");
      canvas.width = 16;
      canvas.height = 16;
      const v = canvas.captureStream(1).getVideoTracks()[0];
      s.addTrack(v);
      return s;
    };
  }, opts);
}
