// 擷取聲音：啟動途中改選裝置時，較早的那次不能影響後來的選擇，也不能繼續收音。
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChannelCapture } from "../../src/lib/audio-capture";

class Track {
  stopped = false;
  listeners: (() => void)[] = [];
  stop() { this.stopped = true; }
  addEventListener(_t: string, f: () => void) { this.listeners.push(f); }
}
class Stream {
  track = new Track();
  constructor(readonly id: string) {}
  getTracks() { return [this.track]; }
  getAudioTracks() { return [this.track]; }
}

/** 裝置與音訊處理都等到測試放行才完成 */
function browser() {
  const mics: { id: string; open: () => Stream }[] = [];
  const contexts: { closed: boolean; loaded: () => void; failed: (e: Error) => void }[] = [];
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: (c: { audio: { deviceId: { exact: string } } }) => new Promise((resolve) => {
    const id = c.audio.deviceId.exact;
    mics.push({ id, open: () => { const s = new Stream(id); resolve(s); return s; } });
  }) } });
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("AudioWorkletNode", class { port = { close() {}, onmessage: null }; disconnect() {} });
  vi.stubGlobal("AudioContext", class {
    state = "running";
    entry = { closed: false, loaded: () => {}, failed: (() => {}) as (e: Error) => void };
    audioWorklet = { addModule: () => new Promise<void>((resolve, reject) => { this.entry.loaded = resolve; this.entry.failed = reject; }) };
    constructor() { contexts.push(this.entry); }
    createMediaStreamSource() { return { connect() {} }; }
    async close() { this.entry.closed = true; this.entry.failed(new Error("AudioContext 已關閉")); }
  });
  return { mics, contexts };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.unstubAllGlobals());

describe("擷取聲音", () => {
  it("第一支麥克風載入途中改選第二支：第一次不丟錯，第二支正常使用", async () => {
    const b = browser();
    const cap = new ChannelCapture(1, null, () => {});
    const first = cap.start({ kind: "device", deviceId: "a" });
    const a = b.mics[0].open();
    await tick();
    const second = cap.start({ kind: "device", deviceId: "b" });
    await expect(first).resolves.toBeUndefined();
    const s = b.mics[1].open();
    await tick();
    b.contexts[1].loaded();
    await second;
    expect(a.track.stopped).toBe(true);
    expect(s.track.stopped).toBe(false);
    expect(cap.stream).toBe(s);
  });

  it("第一支麥克風比第二支晚打開：馬上放掉，不會蓋掉第二支", async () => {
    const b = browser();
    const cap = new ChannelCapture(1, null, () => {});
    const first = cap.start({ kind: "device", deviceId: "a" });
    const second = cap.start({ kind: "device", deviceId: "b" });
    const s = b.mics[1].open();
    await tick();
    b.contexts[0].loaded();
    await second;
    const late = b.mics[0].open();
    await first;
    expect(late.track.stopped).toBe(true);
    expect(cap.stream).toBe(s);
  });

  it("還在打開麥克風時就停止：打開後立刻放掉", async () => {
    const b = browser();
    const cap = new ChannelCapture(1, null, () => {});
    const p = cap.start({ kind: "device", deviceId: "a" });
    cap.stop();
    const s = b.mics[0].open();
    await p;
    expect(s.track.stopped).toBe(true);
    expect(cap.stream).toBeNull();
  });

  it("目前這次真的失敗時照樣丟錯", async () => {
    const b = browser();
    const cap = new ChannelCapture(1, null, () => {});
    const p = cap.start({ kind: "device", deviceId: "a" });
    b.mics[0].open();
    await tick();
    b.contexts[0].failed(new Error("載入失敗"));
    await expect(p).rejects.toThrow("載入失敗");
  });
});
