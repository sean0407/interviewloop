// 只錄使用者自己的麥克風（對方的聲音不錄、不存）。只有在設定開啟「保存自己的錄音」時才會建立。
export class OwnRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mime = "";

  start(selfMic: MediaStream) {
    const tracks = selfMic.getAudioTracks();
    if (!tracks.length || typeof MediaRecorder === "undefined") return false;
    this.mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    this.rec = new MediaRecorder(new MediaStream(tracks), this.mime ? { mimeType: this.mime } : undefined);
    this.rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.rec.start(1000);
    return true;
  }

  set paused(p: boolean) {
    if (!this.rec) return;
    if (p && this.rec.state === "recording") this.rec.pause();
    if (!p && this.rec.state === "paused") this.rec.resume();
  }

  stop(): Promise<Blob | null> {
    const rec = this.rec;
    this.rec = null;
    if (!rec || rec.state === "inactive") return Promise.resolve(this.chunks.length ? new Blob(this.chunks, { type: this.mime || "audio/webm" }) : null);
    return new Promise((resolve) => {
      rec.onstop = () => resolve(this.chunks.length ? new Blob(this.chunks, { type: rec.mimeType || this.mime || "audio/webm" }) : null);
      rec.stop();
    });
  }
}

/** 結束時上傳；失敗不影響產生報告 */
export async function finishOwnRecording(rec: OwnRecorder | null, sessionId: string) {
  if (!rec) return;
  const blob = await rec.stop();
  if (!blob || blob.size === 0) return;
  await fetch(`/api/sessions/${sessionId}/recording`, { method: "POST", headers: { "content-type": blob.type.split(";")[0] || "audio/webm" }, body: blob }).catch(() => undefined);
}
