"use client";
// 兩條聲音分開擷取：對方（分頁／系統聲音，或指定的音訊輸入裝置）與自己（麥克風）。
// 對方的聲音只轉成 16 kHz PCM 送去即時轉文字，不錄下、不儲存。

export type SourceKind = "tab" | "device" | "none";
export type CaptureSource = { kind: SourceKind; deviceId?: string };

import { UserError } from "@/core/say-error";
export class CaptureError extends UserError {}

export async function listInputs(): Promise<MediaDeviceInfo[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === "audioinput");
}

/** 先要一次麥克風權限，裝置名稱才拿得到 */
export async function primeMicPermission(): Promise<void> {
  const s = await navigator.mediaDevices.getUserMedia({ audio: true });
  s.getTracks().forEach((t) => t.stop());
}

export class ChannelCapture {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  stream: MediaStream | null = null;
  muted = false;
  private run = 0; // 每次開始或停止加一；較早的啟動還沒完成就被取代時，用來認出自己已經過期
  lastRms = 0;

  constructor(
    readonly channel: 0 | 1,
    private onFrame: ((buf: Uint8Array) => void) | null,
    private onLevel: (rms: number) => void,
    private onEnded?: () => void,
  ) {}

  setSink(onFrame: ((buf: Uint8Array) => void) | null) {
    this.onFrame = onFrame;
  }

  /** 開始擷取。啟動途中又改選或停止時，較早的這次會安靜結束並放掉裝置，不影響後來的選擇 */
  async start(src: CaptureSource): Promise<void> {
    this.stop();
    if (src.kind === "none") return;
    const run = this.run;
    const replaced = () => run !== this.run;
    let stream: MediaStream;
    try {
      if (src.kind === "tab") {
        // Chrome 規定 getDisplayMedia 要帶 video；我們只用聲音
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        if (stream.getAudioTracks().length === 0) {
          stream.getTracks().forEach((t) => t.stop());
          throw new CaptureError("沒有分享到聲音。請重新分享，並在分享視窗勾選「同時分享分頁音訊」（或「分享系統音訊」）。");
        }
        // 畫面不需要：拿到聲音後立刻關掉影像軌，只留聲音軌（程式不讀取、不傳送任何畫面）
        for (const t of stream.getVideoTracks()) {
          t.stop();
          stream.removeTrack(t);
        }
      } else {
        const own = this.channel === 1;
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: src.deviceId ? { exact: src.deviceId } : undefined,
            // 自己的麥克風開回音消除，避免把喇叭裡對方的聲音當成自己；對方的來源一律原音
            echoCancellation: own,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1,
          },
        });
      }
    } catch (e) {
      if (replaced()) return;
      if (e instanceof CaptureError) throw e;
      const name = (e as DOMException)?.name;
      if (name === "NotAllowedError") throw new CaptureError(src.kind === "tab" ? "你取消了分享，或瀏覽器沒有分享權限。" : "瀏覽器沒有麥克風權限。請在網址列左側的權限設定允許麥克風。");
      if (name === "NotFoundError" || name === "OverconstrainedError") throw new CaptureError("找不到這個音訊裝置，請重新選擇。");
      console.error(e);
      throw new CaptureError("收不到這個來源，請換一個再試。");
    }
    if (replaced()) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    stream.getAudioTracks()[0].addEventListener("ended", () => {
      if (!replaced()) this.onEnded?.();
    });
    const ctx = new AudioContext();
    this.ctx = ctx;
    try {
      await ctx.audioWorklet.addModule("/worklets/pcm-capture.js");
    } catch (e) {
      if (replaced()) return;
      throw e;
    }
    if (replaced()) return; // stop() 已經關掉這次的裝置
    const srcNode = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    const node = new AudioWorkletNode(ctx, "pcm-capture");
    this.node = node;
    node.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      this.lastRms = ev.data.rms;
      this.onLevel(ev.data.rms);
      if (this.muted || !this.onFrame) return;
      const out = new Uint8Array(1 + ev.data.pcm.byteLength);
      out[0] = this.channel;
      out.set(new Uint8Array(ev.data.pcm), 1);
      this.onFrame(out);
    };
    srcNode.connect(node);
    // 不接到喇叭：只處理、不播放
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
  }

  stop() {
    this.run++;
    this.node?.port.close();
    this.node?.disconnect();
    this.node = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.lastRms = 0;
  }
}

/** 指示條用：音量轉成 0–100 */
export function levelPct(rms: number): number {
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

/** 判定「收得到聲音」的門檻（約 -48 dBFS） */
export const HEARD_RMS = 0.004;
