// 直接連即時伺服器的測試工具（不經過網頁）
import { createClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { admin } from "./helpers";

export const RT = "ws://localhost:3101";

/** 以管理權限產生一次性登入連結再兌換，取得使用者的 access token（不需要密碼） */
export async function accessToken(email: string) {
  const { data, error } = await admin().auth.admin.generateLink({ type: "magiclink", email });
  if (error) throw error;
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data: s, error: e2 } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: data.properties.hashed_token });
  if (e2) throw e2;
  return s.session!.access_token;
}

/** 連上即時伺服器送 hello，回傳收到的訊息與關閉代碼 */
export function hello(msg: Record<string, unknown>, after?: (ws: WebSocket) => void, waitMs = 2500): Promise<{ code: number | null; messages: Record<string, unknown>[] }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(RT);
    const messages: Record<string, unknown>[] = [];
    let code: number | null = null;
    const done = () => resolve({ code, messages });
    const timer = setTimeout(() => {
      ws.close();
      setTimeout(done, 100);
    }, waitMs);
    ws.on("open", () => ws.send(JSON.stringify({ type: "hello", ...msg })));
    ws.on("message", (d) => {
      const m = JSON.parse(d.toString());
      messages.push(m);
      if (m.type === "ready" && after) after(ws);
    });
    ws.on("close", (c) => {
      code = c;
      clearTimeout(timer);
      done();
    });
  });
}

/** 保持連線的主控端：可以送訊息、等特定訊息 */
export function hostSocket(token: string, sessionId: string) {
  return openSocket({ role: "host", token, sessionId, lastSeq: 0 });
}

/** 保持連線的手機端（唯讀權杖） */
export function viewerSocket(viewerToken: string) {
  return openSocket({ role: "viewer", viewerToken });
}

async function openSocket(helloMsg: Record<string, unknown>) {
  const ws = new WebSocket(RT);
  const messages: Record<string, unknown>[] = [];
  let closed: number | null = null;
  ws.on("message", (d) => messages.push(JSON.parse(d.toString())));
  ws.on("close", (c) => {
    closed = c;
  });
  await new Promise<void>((res, rej) => {
    ws.once("open", () => res());
    ws.once("error", rej);
  });
  ws.send(JSON.stringify({ type: "hello", ...helloMsg }));
  const waitFor = async (pred: (m: Record<string, unknown>) => boolean, timeoutMs = 10_000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const m = messages.find(pred);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`等不到訊息；目前收到：${messages.map((m) => m.type).join(",")}`);
  };
  await waitFor((m) => m.type === "ready");
  return {
    ws,
    messages,
    waitFor,
    send: (m: Record<string, unknown>) => ws.send(JSON.stringify(m)),
    closedCode: () => closed,
    close: () => ws.close(),
  };
}
