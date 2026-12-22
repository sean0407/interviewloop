"use client";
// 瀏覽器端的即時連線：斷線自動重連（帶上已收到的最後一段逐字稿序號，讓伺服器只補傳缺的部分），並以心跳偵測假連線。

export type ConnState = "connecting" | "open" | "reconnecting" | "ended";

export function realtimeUrl(): string {
  const fixed = process.env.NEXT_PUBLIC_REALTIME_URL;
  if (fixed) return fixed;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.hostname}:3101`;
}

type Opts = {
  url?: string;
  /** 每次連線（含重連）時送出的 hello 內容；可在這裡拿最新的登入權杖 */
  hello: () => Promise<Record<string, unknown>>;
  onMessage: (msg: Record<string, unknown> & { type: string }) => void;
  onState: (s: ConnState, attempt: number) => void;
};

export class RealtimeClient {
  private ws: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPong = 0;
  readonly url: string;

  constructor(private o: Opts) {
    this.url = o.url ?? realtimeUrl();
  }

  connect() {
    this.stopped = false;
    this.open();
  }

  private open() {
    if (this.stopped) return;
    this.o.onState(this.attempt === 0 ? "connecting" : "reconnecting", this.attempt);
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = async () => {
      try {
        ws.send(JSON.stringify({ type: "hello", ...(await this.o.hello()) }));
      } catch {
        ws.close();
      }
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      let msg: Record<string, unknown> & { type: string };
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === "pong") {
        this.lastPong = Date.now();
        return;
      }
      if (msg.type === "ready") {
        this.attempt = 0;
        this.lastPong = Date.now();
        this.startPing();
        this.o.onState("open", 0);
      }
      if (msg.type === "ended") this.stopped = true;
      this.o.onMessage(msg);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.stopPing();
      this.ws = null;
      if (this.stopped || ev.code === 4003) {
        this.o.onState("ended", this.attempt);
        if (ev.code === 4003) this.o.onMessage({ type: "auth_failed", reason: ev.reason });
        return;
      }
      this.scheduleRetry();
    };
  }

  private scheduleRetry() {
    if (this.stopped) return;
    this.attempt++;
    this.o.onState("reconnecting", this.attempt);
    const delay = Math.min(5000, 400 * 2 ** Math.min(this.attempt - 1, 4));
    this.retryTimer = setTimeout(() => this.open(), delay);
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      // 20 秒沒有回應就當作斷線，主動重連
      if (Date.now() - this.lastPong > 20_000) {
        ws.close();
        return;
      }
      ws.send(JSON.stringify({ type: "ping", t: Date.now() }));
    }, 5000);
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  get isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  send(msg: Record<string, unknown>): boolean {
    if (!this.isOpen) return false;
    this.ws!.send(JSON.stringify(msg));
    return true;
  }

  sendBinary(buf: ArrayBuffer | Uint8Array): void {
    if (this.isOpen && this.ws!.bufferedAmount < 1_000_000) this.ws!.send(buf);
  }

  close() {
    this.stopped = true;
    this.stopPing();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close(1000, "client close");
    this.ws = null;
  }
}
