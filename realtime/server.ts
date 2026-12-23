// 即時協助的長連線伺服器（WebSocket）。
// 為什麼獨立成一個常駐程式：Vercel 的函式不適合維持長時間的 WebSocket 連線與串流語音辨識，
// 所以即時管線放在可常駐的 Node 程式（本機開發用 tsx 執行；上線時部署到可常駐的主機）。
//
// 通訊協定：
// - 文字訊息為 JSON；二進位訊息是音訊：第 1 個位元組是聲道（0＝對方、1＝自己），後面是 16 kHz、16-bit 單聲道 PCM。
// - 主控端（電腦）以 Supabase 登入權杖驗證；手機以一次性配對換到的觀看權杖驗證，只能看提示卡。
// - 對方的聲音只送進語音辨識，不寫入任何儲存。
import "./env"; // 一定要最先載入
import http from "node:http";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { adminClient, logError } from "../src/server/admin";
import { loadJobContext } from "../src/server/context";
import { addSessionUsage, endSession, recordMetric, reportLostUsage, saveSessionUsage, tickSession } from "../src/server/sessions";
import { generateReport } from "../src/server/report";
import { verifyViewerToken } from "../src/server/tokens";
import { getAI, usageFromError } from "../src/core/ai";
import { getStt, resolveStt, type SttProvider, type SttStream } from "../src/core/stt";
import { loadSettings } from "../src/server/plans";
import { getVision } from "../src/core/vision";
import { LiveEngine, type Card, type EngineEvent, type Segment } from "../src/core/live/engine";
import { CodeLanguage } from "../src/core/ai/schemas";
import { AudioBudget, BillingClock, Throttle } from "../src/core/billing-clock";
import { UsageBuffer } from "../src/core/usage-buffer";

const PORT = Number(process.env.REALTIME_PORT || 3101);
const TICK_SEC = 15;
const RECONNECT_GRACE_MS = Number(process.env.REALTIME_GRACE_MS || 5 * 60_000);
// 模擬面試的房間：超過本場上限 2 分鐘或 15 分鐘沒有新的一輪就關閉（語音辨識不會一直跑）
const MOCK_GRACE_SEC = 120;
const MOCK_IDLE_MS = 15 * 60_000;
// 音訊最多接受即時速度的 2 倍（每聲道每秒 64,000 位元組），避免灌入大量音訊造成語音辨識費用
const AUDIO_MAX_BYTES_PER_SEC = 64_000;
// 會呼叫模型的指令
const COSTLY = new Set(["typed_question", "manual_trigger", "code_problem", "code_solution", "mock_line"]);
// 每分鐘最多幾次（正常使用碰不到；程式碼解答每張卡每種語言只產生一次並保留，不另外限制）
const COMMAND_LIMITS: Record<string, { max: number; windowMs: number }> = {
  typed_question: { max: 20, windowMs: 60_000 },
  manual_trigger: { max: 20, windowMs: 60_000 },
  code_problem: { max: 6, windowMs: 60_000 },
  mock_line: { max: 30, windowMs: 60_000 },
};
// 收到會花錢的指令前，最多隔幾秒重新確認一次場次仍在進行（網頁可能已從 /api/sessions/[id]/end 結束場次）
const STATUS_RECHECK_MS = 3000;
const testFaultsAllowed = () => process.env.ALLOW_TEST_FAULTS === "1" && process.env.NODE_ENV !== "production";

type Client = { ws: WebSocket; role: "host" | "viewer" };

class Room {
  readonly hosts = new Set<WebSocket>();
  readonly viewers = new Set<WebSocket>();
  engine!: LiveEngine;
  private streams: Partial<Record<"other" | "self", { s: SttStream; startWall: number }>> = {};
  private sttSeconds = 0;
  private llm: UsageBuffer;
  private tick: NodeJS.Timeout | null = null;
  private graceTimer: NodeJS.Timeout | null = null;
  private stt!: SttProvider; // init() 依管理頁的選擇決定，整場不變
  private sttKeywords: string[] = [];
  private draining: Promise<void>[] = [];
  private writes = new Set<PromiseLike<unknown>>(); // 還沒寫完的逐字稿
  private elapsedSec = 0;
  private maxSeconds: number;
  ended = false;
  private sttRetryAt = 0;
  private clock = new BillingClock();
  private throttle = new Throttle(COMMAND_LIMITS);
  private audioBudget = new AudioBudget(AUDIO_MAX_BYTES_PER_SEC);
  private statusCheckedAt = Date.now();

  constructor(
    readonly sessionId: string,
    readonly userId: string,
    readonly jobId: string,
    readonly language: "zh" | "en",
    readonly kind: "live" | "mock",
    state: { max_seconds?: number },
    elapsed: number,
    readonly startedAt: number,
    private savedStt: string | null,
  ) {
    this.llm = new UsageBuffer(
      (llm, batchId) => addSessionUsage(adminClient(), sessionId, { llm }, batchId),
      (llm, e) => void reportLostUsage({ sessionId, userId }, { llm }, e),
    );
    this.maxSeconds = state.max_seconds ?? 90 * 60;
    this.elapsedSec = elapsed;
  }

  async init() {
    const db = adminClient();
    // 這一場第一次連線時決定用哪一家並記下來；重啟或重連後沿用，不受之後的切換影響
    const wanted = this.savedStt ?? (await loadSettings(db)).stt_provider;
    const used = resolveStt(wanted);
    this.stt = getStt(used);
    if (used !== "fake" && wanted && used !== wanted) void logError({ sessionId: this.sessionId, userId: this.userId, source: "stt", message: `${wanted} 沒有金鑰，這一場改用 ${used}` });
    if (used !== this.savedStt) {
      const { error } = await db.from("sessions").update({ stt_provider: used }).eq("id", this.sessionId);
      if (error) throw error;
    }
    const { ctx, bank } = await loadJobContext(db, this.jobId, this.userId);
    this.sttKeywords = [ctx.company, ctx.title].filter(Boolean);
    const { data: segs } = await db.from("transcript_segments").select("seq,speaker,text,t_ms").eq("session_id", this.sessionId).order("seq");
    const { data: cards } = await db.from("prompt_cards").select("*").eq("session_id", this.sessionId).order("seq");
    this.engine = new LiveEngine({
      ai: getAI(),
      ctx: { ...ctx, language: this.language },
      bank,
      emit: (e) => this.onEngine(e),
      startSeq: segs?.length ? segs[segs.length - 1].seq : 0,
      startCardSeq: cards?.length ? cards[cards.length - 1].seq : 0,
    });
    // 伺服器重新啟動後，從資料庫接續逐字稿與提示卡
    for (const s of segs ?? []) this.engine.segments.push({ seq: s.seq, speaker: s.speaker, text: s.text, tMs: s.t_ms });
    for (const c of cards ?? [])
      this.engine.cards.push({ id: c.id, seq: c.seq, question: c.question, trigger: c.trigger, source: c.source, questionId: c.question_id, content: c.content, status: "complete", latencyFirstMs: c.latency_first_ms, latencyFullMs: c.latency_full_ms });
    // 還在解的程式題也接回來，口頭追問才知道是哪一題
    this.engine.codeProblem = this.engine.cards.filter((c) => c.content.code).at(-1)?.content.code?.problem ?? null;
    this.tick = setInterval(() => void this.onTick(), TICK_SEC * 1000);
  }

  private async onTick() {
    if (this.ended) return;
    const db = adminClient();
    await this.llm.flush();
    if (this.kind !== "live") {
      // 模擬面試的計時由模擬面試的 API 以伺服器時鐘結算；這裡確認場次還在進行，否則關閉房間（停止語音辨識）
      const { data: s } = await db.from("sessions").select("status,last_active_at").eq("id", this.sessionId).maybeSingle();
      this.statusCheckedAt = Date.now();
      if (!s || s.status !== "active") return this.end("ended_elsewhere");
      if ((Date.now() - this.startedAt) / 1000 > this.maxSeconds + MOCK_GRACE_SEC) return this.end("time_cap");
      if (Date.now() - new Date(s.last_active_at).getTime() > MOCK_IDLE_MS) return this.end("idle");
      return;
    }
    // 計費：主控端實際連線的時間（不是取樣）
    const secs = this.clock.take(Date.now());
    let status: string;
    try {
      status = await tickSession(db, this.sessionId, secs);
    } catch (err) {
      // 寫入失敗：秒數放回時鐘，下一次一起結算（不會漏記，也不會重複）
      this.clock.refund(secs);
      void logError({ sessionId: this.sessionId, userId: this.userId, source: "billing", message: (err as Error).message });
      return;
    }
    this.statusCheckedAt = Date.now();
    // 場次已從別處結束（網頁的結束按鈕、開了新的一場、刪除）：這次取出的秒數沒有累加，放回時鐘、在結束時補記；
    // 房間跟著結束，之後的用量不會在沒人計費的情況下繼續
    if (status !== "active") {
      this.clock.refund(secs);
      return this.end("ended_elsewhere");
    }
    this.elapsedSec += secs;
    // 單場上限 90 分鐘：到了就自動結束（額度或花費上限不會中斷進行中的場次）
    if (this.elapsedSec >= this.maxSeconds) await this.end("time_cap");
  }

  /** 會花錢的指令前確認場次仍在進行（最多每 3 秒查一次資料庫） */
  private async stillActive(): Promise<boolean> {
    if (this.ended) return false;
    if (Date.now() - this.statusCheckedAt < STATUS_RECHECK_MS) return true;
    this.statusCheckedAt = Date.now();
    const { data: s } = await adminClient().from("sessions").select("status").eq("id", this.sessionId).maybeSingle();
    if (s?.status === "active") return true;
    await this.end("ended_elsewhere");
    return false;
  }

  broadcastViewers(msg: unknown) {
    const s = JSON.stringify(msg);
    for (const ws of this.viewers) if (ws.readyState === WebSocket.OPEN) ws.send(s);
  }

  broadcast(msg: unknown, to: "all" | "hosts" = "all") {
    const s = JSON.stringify(msg);
    for (const ws of this.hosts) if (ws.readyState === WebSocket.OPEN) ws.send(s);
    if (to === "all") for (const ws of this.viewers) if (ws.readyState === WebSocket.OPEN) ws.send(s);
  }

  private onEngine(e: EngineEvent) {
    const db = adminClient();
    switch (e.type) {
      case "transcript":
        if (this.kind === "live") {
          const write = db.from("transcript_segments").insert({ session_id: this.sessionId, user_id: this.userId, seq: e.seg.seq, speaker: e.seg.speaker, text: e.seg.text, t_ms: e.seg.tMs }).then(({ error }) => {
            if (error) void logError({ sessionId: this.sessionId, userId: this.userId, source: "transcript", message: error.message });
            this.writes.delete(write);
          });
          this.writes.add(write);
        }
        // 手機第二螢幕只看提示卡：逐字稿只送給主控端
        this.broadcast({ type: "transcript", seg: e.seg }, "hosts");
        break;
      case "card":
        this.broadcast({ type: "card", card: e.card }, "hosts");
        this.broadcastViewers({ type: "card", card: viewerCard(e.card) });
        if (e.card.status === "complete") void this.saveCard(e.card);
        break;
      case "status":
        this.broadcast(e);
        break;
      case "usage":
        this.llm.add(e.llm);
        break;
      case "question_detected":
        this.broadcast(e, "hosts");
        break;
      case "error":
        void logError({ sessionId: this.sessionId, userId: this.userId, source: e.source, message: e.message });
        break;
    }
  }

  private async saveCard(c: Card) {
    const db = adminClient();
    const { error } = await db.from("prompt_cards").upsert({
      id: c.id,
      session_id: this.sessionId,
      user_id: this.userId,
      seq: c.seq,
      question: c.question,
      trigger: c.trigger,
      source: c.source,
      question_id: c.questionId,
      content: c.content,
      latency_first_ms: c.latencyFirstMs,
      latency_full_ms: c.latencyFullMs,
    });
    if (error) await logError({ sessionId: this.sessionId, userId: this.userId, source: "card", message: error.message });
    if (c.latencyFirstMs != null && c.trigger !== "code")
      await recordMetric(db, { sessionId: this.sessionId, userId: this.userId, name: "card_first_ms", value: c.latencyFirstMs, meta: { source: c.source, trigger: c.trigger, stt: this.stt.name } });
  }

  private openStream(ch: "other" | "self") {
    if (this.streams[ch]) return this.streams[ch]!;
    const startWall = Date.now();
    const s: SttStream = this.stt.open({
      language: this.language,
      channel: ch,
      keywords: this.sttKeywords,
      handlers: {
        onPartial: (text) => this.broadcast({ type: "partial", speaker: ch, text }, "hosts"),
        onFinal: (r) => {
          if (this.streams[ch]?.s === s) this.engine.setSttDown(false);
          this.engine.onFinal(ch, r.text, startWall + r.endMs);
        },
        onWarning: (message) => void logError({ sessionId: this.sessionId, userId: this.userId, source: `stt_${ch}`, message }),
        onError: (err) => {
          void logError({ sessionId: this.sessionId, userId: this.userId, source: `stt_${ch}`, message: err.message });
          this.engine.setSttDown(true);
          this.dropStream(ch);
        },
      },
    });
    this.streams[ch] = { s, startWall };
    return this.streams[ch]!;
  }

  private dropStream(ch: "other" | "self") {
    const cur = this.streams[ch];
    if (!cur) return;
    try {
      cur.s.close();
    } catch {
      /* 已關閉 */
    }
    // 最後幾句的結果回來、連線關閉後，才算得準實際送出的秒數
    this.draining.push((cur.s.drained ?? Promise.resolve()).then(() => void (this.sttSeconds += cur.s.audioSeconds)));
    delete this.streams[ch];
    this.sttRetryAt = Date.now() + 3000;
  }

  onAudio(buf: Buffer) {
    if (this.ended || buf.length < 3) return;
    // 場次可能已從網頁結束：最多每 3 秒向資料庫確認一次，結束後最多 3 秒就停止送去辨識
    if (Date.now() - this.statusCheckedAt >= STATUS_RECHECK_MS) void this.stillActive();
    if (this.engine.faults.stt) return; // 測試用：模擬語音辨識失效
    const ch = buf[0] === 0 ? "other" : "self";
    if (!this.audioBudget.allow(ch, buf.length - 1, Date.now())) return; // 超過即時速度的音訊直接丟掉
    if (!this.streams[ch] && Date.now() < this.sttRetryAt) return;
    try {
      this.openStream(ch).s.write(buf.subarray(1));
    } catch (e) {
      this.sttRetryAt = Date.now() + 3000; // 開不起來時隔幾秒再試，不要每包聲音都寫一筆錯誤
      this.engine.setSttDown(true);
      void logError({ sessionId: this.sessionId, userId: this.userId, source: "stt", message: (e as Error).message });
    }
  }

  async onCommand(msg: Record<string, unknown>, ws: WebSocket) {
    const e = this.engine;
    const type = String(msg.type);
    if (this.ended) return;
    if (COSTLY.has(type)) {
      if (!this.throttle.allow(type, Date.now())) {
        ws.send(JSON.stringify({ type: "notice", message: "操作太頻繁，請稍等一下再試" }));
        return;
      }
      if (!(await this.stillActive())) return;
    }
    switch (msg.type) {
      case "manual_trigger":
        if (!e.manualTrigger()) ws.send(JSON.stringify({ type: "notice", message: "還沒有聽到對方說話，可以直接打字輸入問題。" }));
        break;
      case "typed_question":
        e.typedQuestion(String(msg.text ?? "").slice(0, 1000));
        break;
      case "pause":
        e.setPaused(Boolean(msg.paused));
        break;
      case "auto":
        e.setAuto(Boolean(msg.auto));
        break;
      case "code_problem": {
        const lang = CodeLanguage.catch("python").parse(msg.language);
        let text = String(msg.text ?? "").trim();
        if (!text && typeof msg.image === "string") {
          try {
            const r = await getVision().readProblem(Buffer.from(msg.image, "base64"), String(msg.mime || "image/png"));
            this.llm.add(r.usage);
            text = r.text;
            ws.send(JSON.stringify({ type: "problem_read", text, confidence: r.confidence }));
          } catch (err) {
            this.llm.add(usageFromError(err));
            console.error("讀取截圖失敗", (err as Error).message);
            ws.send(JSON.stringify({ type: "notice", message: "這張截圖沒有讀成功。可以改用貼上題目文字。" }));
            return;
          }
        }
        if (text) await e.codeProblemCard(text.slice(0, 8000), lang);
        break;
      }
      case "code_solution": {
        const lang = CodeLanguage.safeParse(msg.language);
        if (!lang.success) return;
        await e.codeSolution(String(msg.cardId), lang.data);
        break;
      }
      case "code_clear":
        e.clearCodeProblem();
        break;
      case "mock_line":
        // 模擬面試的協助視窗：把面試官剛說的話當成「對方」的一句話，走和正式面試相同的提示流程
        if (this.kind !== "mock") return;
        e.onFinal("other", String(msg.text ?? "").slice(0, 2000));
        break;
      case "end":
        // 模擬面試的場次由模擬面試的 API 結束並產生報告；這裡只結算語音辨識用量、關閉即時連線
        await this.end("user");
        break;
      case "test_inject":
        if (!testFaultsAllowed()) return;
        e.onFinal(msg.speaker === "self" ? "self" : "other", String(msg.text ?? ""));
        break;
      case "test_fault":
        if (!testFaultsAllowed()) return;
        if (msg.target === "stt") {
          e.faults.stt = Boolean(msg.on);
          e.setSttDown(Boolean(msg.on));
        } else if (msg.target === "ai") {
          e.faults.ai = Boolean(msg.on);
          e.status();
        } else if (msg.target === "socket") {
          ws.terminate(); // 模擬網路中斷
        }
        break;
    }
  }

  attach(c: Client) {
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
    (c.role === "host" ? this.hosts : this.viewers).add(c.ws);
    if (c.role === "host") this.clock.start(Date.now());
  }

  detach(c: Client) {
    (c.role === "host" ? this.hosts : this.viewers).delete(c.ws);
    if (this.hosts.size === 0) this.clock.stop(Date.now());
    if (this.hosts.size === 0 && !this.ended) {
      // 主控端斷線：保留一段時間讓它重連；逾時就結束場次，避免一直計費
      this.graceTimer = setTimeout(() => void this.end("disconnected"), RECONNECT_GRACE_MS);
    }
  }

  async end(reason: string) {
    if (this.ended) return;
    this.ended = true;
    if (this.tick) clearInterval(this.tick);
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.engine.setPaused(true); // 之後才到的文字只進逐字稿，不再觸發提示
    for (const ch of ["other", "self"] as const) this.dropStream(ch);
    // 等最後一句話進逐字稿再結算與產生報告；轉接器自己最多等 3 秒，這裡再加一道保險
    await Promise.race([Promise.all(this.draining), new Promise((r) => setTimeout(r, 5000))]);
    await Promise.all(this.writes);
    const db = adminClient();
    // 資料庫出錯也一定要把房間移除、關閉連線（否則主控端重連會接到一個不計時的房間）
    try {
      await this.llm.settle();
      if (this.sttSeconds) await saveSessionUsage(db, this.sessionId, { stt: [{ provider: this.stt.ratesKey(this.language), seconds: this.sttSeconds }] });
      if (this.kind === "live") {
        // 最後一段不足一個計時週期的時間也要算；場次已從別處結束或被刪除時，補記到那一場（或帳本）
        const extra = this.clock.takeFinal(Date.now());
        const r = await endSession(db, this.sessionId, extra);
        if (r.alreadyEnded && extra > 0) {
          const { error } = await db.rpc("settle_late_seconds", { p_id: this.sessionId, p_seconds: extra });
          if (error) throw error;
        }
        this.broadcast({ type: "ended", sessionId: this.sessionId, reason });
        await generateReport(db, this.sessionId);
        this.broadcast({ type: "report_ready", sessionId: this.sessionId });
      } else {
        this.broadcast({ type: "ended", sessionId: this.sessionId, reason });
      }
    } catch (err) {
      void logError({ sessionId: this.sessionId, userId: this.userId, source: "billing", message: `結束場次失敗：${(err as Error).message}` });
      this.broadcast({ type: "ended", sessionId: this.sessionId, reason });
    } finally {
      rooms.delete(this.sessionId);
      setTimeout(() => {
        for (const ws of [...this.hosts, ...this.viewers]) ws.close(1000, "ended");
      }, 500);
    }
  }

  snapshot(lastSeq: number, role: "host" | "viewer" = "host") {
    const e = this.engine;
    const status = { stt: e.sttDown || e.faults.stt ? "down" : "ok", ai: e.aiDown || e.faults.ai ? "down" : "ok", paused: e.paused, auto: e.auto };
    // 手機第二螢幕（配對碼取得的唯讀權杖）只拿到提示卡與狀態，不含逐字稿、定稿擬答全文、程式題目
    if (role === "viewer") return { type: "ready", sessionId: this.sessionId, kind: this.kind, language: this.language, cards: e.cards.map(viewerCard), status };
    return {
      type: "ready",
      sessionId: this.sessionId,
      kind: this.kind,
      language: this.language,
      transcript: e.segments.filter((s: Segment) => s.seq > lastSeq),
      cards: e.cards,
      finalized: e.finalizedList(),
      status,
      codeProblem: e.codeProblem,
      testFaults: testFaultsAllowed(),
    };
  }
}

/**
 * 手機第二螢幕看到的提示卡：只留手機畫面會顯示的欄位。
 * 程式題只送考點與步驟（題目全文與完整程式碼只在電腦上）；比對資訊不送。
 */
function viewerCard(c: Card): Card {
  const { matchedQuestion: _m, similarity: _s, full: _f, finalizedList: _l, error: _e, code, ...rest } = c.content;
  void [_m, _s, _f, _l, _e];
  if (c.source === "unavailable") return { ...c, question: code ? "程式題" : c.question, content: { firstLine: "提示暫時停了，請看電腦上的定稿答案。" } };
  if (!code) return { ...c, content: rest };
  return { ...c, question: "程式題", content: { ...rest, code: { problem: "", hint: code.hint, solutions: {} } } };
}

const rooms = new Map<string, Room>();
const loading = new Map<string, Promise<Room | null>>();

async function getRoom(sessionId: string): Promise<Room | null> {
  const r = rooms.get(sessionId);
  if (r) return r;
  const pending = loading.get(sessionId);
  if (pending) return pending;
  const p = (async () => {
    const { data: s } = await adminClient().from("sessions").select("*").eq("id", sessionId).maybeSingle();
    if (!s || s.status !== "active") return null;
    const room = new Room(s.id, s.user_id, s.job_id, s.language, s.kind, s.state ?? {}, s.billable_seconds ?? 0, new Date(s.started_at).getTime(), s.stt_provider ?? null);
    await room.init();
    rooms.set(sessionId, room);
    return room;
  })().finally(() => loading.delete(sessionId));
  loading.set(sessionId, p);
  return p;
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, stt: process.env.STT_PROVIDER || "fake", ai: process.env.AI_PROVIDER || "fake" }));
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server, maxPayload: 12 * 1024 * 1024 });

wss.on("connection", (ws) => {
  let client: Client | null = null;
  let room: Room | null = null;
  const helloTimer = setTimeout(() => ws.close(4001, "hello timeout"), 10_000);

  ws.on("message", async (data: RawData, isBinary) => {
    try {
      if (isBinary) {
        if (client?.role === "host" && room) room.onAudio(data as Buffer);
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", t: msg.t }));
        return;
      }
      if (!client) {
        if (msg.type !== "hello") return;
        clearTimeout(helloTimer);
        let sessionId: string;
        let role: "host" | "viewer";
        if (msg.role === "viewer") {
          const v = verifyViewerToken(String(msg.viewerToken ?? ""));
          if (!v) return ws.close(4003, "invalid viewer token");
          sessionId = v.sessionId;
          role = "viewer";
        } else {
          const { data: u } = await adminClient().auth.getUser(String(msg.token ?? ""));
          if (!u?.user) return ws.close(4003, "unauthorized");
          const { data: s } = await adminClient().from("sessions").select("user_id,status").eq("id", String(msg.sessionId)).maybeSingle();
          if (!s || s.user_id !== u.user.id) return ws.close(4003, "forbidden");
          if (s.status !== "active") {
            ws.send(JSON.stringify({ type: "ended", sessionId: msg.sessionId, reason: "already_ended" }));
            return ws.close(1000, "ended");
          }
          sessionId = String(msg.sessionId);
          role = "host";
        }
        room = await getRoom(sessionId);
        if (!room) {
          ws.send(JSON.stringify({ type: "ended", sessionId, reason: "not_active" }));
          return ws.close(1000, "ended");
        }
        client = { ws, role };
        room.attach(client);
        ws.send(JSON.stringify(room.snapshot(Number(msg.lastSeq ?? 0), role)));
        return;
      }
      if (client.role === "host" && room) await room.onCommand(msg, ws);
    } catch (e) {
      ws.send(JSON.stringify({ type: "notice", message: "伺服器處理訊息時發生錯誤" }));
      void logError({ source: "realtime", message: (e as Error).message });
    }
  });

  ws.on("close", () => {
    clearTimeout(helloTimer);
    if (client && room) room.detach(client);
  });
});

server.listen(PORT, () => {
  console.log(`[realtime] listening on :${PORT} (stt=${process.env.STT_PROVIDER || "fake"}, ai=${process.env.AI_PROVIDER || "fake"})`);
});
