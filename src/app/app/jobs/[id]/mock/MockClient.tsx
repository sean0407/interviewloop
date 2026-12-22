"use client";
// 模擬面試：開場設定 → 文字或語音對話（面試中不給回饋）→ 時間到自然收尾 → 檢討報告。
// 可同時開啟「協助視窗」，用和正式面試相同的提示流程練習一邊聽、一邊看、一邊回答。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { T } from "@/copy/zh";
import { createClient } from "@/lib/supabase/client";
import { RealtimeClient } from "@/lib/realtime-client";
import { ChannelCapture, CaptureError } from "@/lib/audio-capture";
import { OwnRecorder, finishOwnRecording } from "@/lib/own-recorder";
import { PromptCard, type DisplayMode } from "@/components/PromptCard";
import type { Card, Segment } from "@/core/live/engine";

type Job = { id: string; company: string; title: string; language: "zh" | "en" };
type Msg = { seq: number; speaker: "other" | "self"; text: string };
export type ResumeState = { sessionId: string; mode: "text" | "voice"; config: Record<string, unknown>; startedAt: string; lastActiveAt: string; transcript: Msg[] };

type Config = { type: string; minutes: number; difficulty: string; style: string; mode: "text" | "voice"; assist: boolean };

const noopSub = () => () => {};

export function MockClient({
  job,
  maxMinutes,
  retry,
  resume,
  zhAssist,
  displayMode,
  saveOwnAudio = false,
}: {
  job: Job;
  maxMinutes: number;
  retry: string | null;
  resume: ResumeState | null;
  zhAssist: boolean;
  displayMode: DisplayMode;
  saveOwnAudio?: boolean;
}) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(noopSub, () => true, () => false);
  const [phase, setPhase] = useState<"setup" | "running" | "finishing">("setup");
  const [cfg, setCfg] = useState<Config>({
    type: job.language === "en" ? "english" : retry ? "behavioral" : "behavioral",
    minutes: retry ? Math.min(5, maxMinutes) : Math.min(10, maxMinutes),
    difficulty: "normal",
    style: "neutral",
    mode: "text",
    assist: false,
  });
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number>(0);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [cards, setCards] = useState<Card[]>([]);
  const [talking, setTalking] = useState(false);
  const [partial, setPartial] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const rt = useRef<RealtimeClient | null>(null);
  const mic = useRef<ChannelCapture | null>(null);
  const recorder = useRef<OwnRecorder | null>(null);
  const saveAudioRef = useRef(saveOwnAudio);
  const listening = useRef(false);
  const stopAt = useRef<number | null>(null);
  const answerRef = useRef("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const cfgRef = useRef(cfg);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    cfgRef.current = cfg;
  }, [cfg]);
  useEffect(() => {
    answerRef.current = answer;
  }, [answer]);
  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: "end" });
  }, [msgs]);
  useEffect(() => {
    if (phase !== "running") return;
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [phase]);
  useEffect(
    () => () => {
      rt.current?.close();
      mic.current?.stop();
    },
    [],
  );

  const connect = useCallback(async (sid: string) => {
    const supabase = createClient();
    const client = new RealtimeClient({
      hello: async () => {
        const { data } = await supabase.auth.getSession();
        return { role: "host", token: data.session?.access_token ?? "", sessionId: sid, lastSeq: 1e9 };
      },
      onState: () => undefined,
      onMessage: (m) => {
        if (m.type === "card") {
          const c = m.card as Card;
          setCards((prev) => {
            const i = prev.findIndex((x) => x.id === c.id);
            if (i < 0) return [...prev, c];
            const n = prev.slice();
            n[i] = c;
            return n;
          });
        } else if (m.type === "transcript") {
          const seg = m.seg as Segment;
          if (seg.speaker !== "self") return;
          // 正在回答（或剛放開、還在收尾）時，把辨識出的句子接到回答框
          if (listening.current || (stopAt.current && Date.now() - stopAt.current < 2500)) {
            setAnswer((a) => (a ? `${a} ${seg.text}` : seg.text));
            setPartial("");
          }
        } else if (m.type === "partial" && m.speaker === "self" && listening.current) {
          setPartial(String(m.text ?? ""));
        }
      },
    });
    rt.current = client;
    client.connect();
    if (cfgRef.current.mode === "voice") {
      const cap = new ChannelCapture(1, (buf) => client.sendBinary(buf), () => undefined);
      cap.muted = true;
      mic.current = cap;
      try {
        await cap.start({ kind: "device" });
        // 只在開啟「保存自己的錄音」時錄，且只錄按下「開始回答」到「回答完畢」之間
        if (saveAudioRef.current && cap.stream) {
          const rec = new OwnRecorder();
          if (rec.start(cap.stream)) {
            rec.paused = true;
            recorder.current = rec;
          }
        }
      } catch (e) {
        setErr(e instanceof CaptureError ? e.message : "無法使用麥克風，可以改用打字回答。");
      }
    }
  }, []);

  const playReply = useCallback(
    async (audio: { base64: string; mime: string } | undefined, releasedAt: number | null, sid: string) => {
      if (!audio) return;
      const bytes = Uint8Array.from(atob(audio.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: audio.mime }));
      setAudioUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return url;
      });
      const el = audioRef.current;
      if (!el) return;
      el.src = url;
      const onPlaying = () => {
        el.removeEventListener("playing", onPlaying);
        if (releasedAt != null) void fetch(`/api/sessions/${sid}/metric`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "mock_voice_reply_ms", value: performance.now() - releasedAt }) });
      };
      el.addEventListener("playing", onPlaying);
      await el.play().catch(() => setErr("瀏覽器擋下了自動播放，請按播放鍵聽面試官的問題。"));
    },
    [],
  );

  const turn = useCallback(
    async (sid: string, body: { answer?: string; end?: boolean }, releasedAt: number | null = null) => {
      setBusy(true);
      setErr(null);
      const r = await fetch(`/api/mock/${sid}/turn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      setBusy(false);
      if (!r.ok) {
        if (b.done) router.push(`/app/sessions/${sid}?from=mock`);
        setErr(b.error ?? "發生錯誤，請再試一次");
        return false;
      }
      if (body.answer) setMsgs((m) => [...m, { seq: b.seq - 2, speaker: "self", text: body.answer! }]);
      if (b.reply) {
        setMsgs((m) => [...m, { seq: b.seq - 1, speaker: "other", text: b.reply }]);
        if (cfgRef.current.assist) rt.current?.send({ type: "mock_line", text: b.reply });
        await playReply(b.audio, releasedAt, sid);
      }
      if (b.done) {
        setPhase("finishing");
        const rec = recorder.current;
        recorder.current = null;
        await finishOwnRecording(rec, sid);
        rt.current?.send({ type: "end" });
        mic.current?.stop();
        router.push(`/app/sessions/${sid}?from=mock`);
      }
      return true;
    },
    [playReply, router],
  );

  async function start() {
    setErr(null);
    setBusy(true);
    const language = cfg.type === "english" ? "en" : job.language;
    const r = await fetch("/api/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: job.id, kind: "mock", mode: cfg.mode, language, config: { type: cfg.type, minutes: cfg.minutes, difficulty: cfg.difficulty, style: cfg.style, singleQuestion: retry } }),
    });
    const b = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) {
      setErr(b.error ?? "無法開始");
      if (r.status === 402) router.push(`/pricing?reason=${encodeURIComponent(b.reason ?? "")}`);
      return;
    }
    setSessionId(b.sessionId);
    setStartedAt(Date.now());
    setNow(Date.now());
    setPhase("running");
    if (cfg.mode === "voice" || cfg.assist) await connect(b.sessionId);
    await turn(b.sessionId, {});
  }

  async function resumeSession() {
    if (!resume) return;
    const c = resume.config as Partial<Config>;
    const next: Config = { ...cfg, type: String(c.type ?? cfg.type), minutes: Number(c.minutes ?? cfg.minutes), mode: resume.mode, assist: false };
    setCfg(next);
    cfgRef.current = next;
    setSessionId(resume.sessionId);
    setStartedAt(new Date(resume.startedAt).getTime());
    setNow(Date.now());
    setMsgs(resume.transcript);
    setPhase("running");
    if (next.mode === "voice") await connect(resume.sessionId);
  }

  async function submit(releasedAt: number | null = null) {
    const a = answerRef.current.trim();
    if (!a || !sessionId || busy) return;
    setAnswer("");
    setPartial("");
    await turn(sessionId, { answer: a }, releasedAt);
  }

  function startTalk() {
    if (talking || busy) return;
    audioRef.current?.pause();
    listening.current = true;
    stopAt.current = null;
    if (mic.current) mic.current.muted = false;
    if (recorder.current) recorder.current.paused = false;
    setTalking(true);
  }

  async function stopTalk() {
    if (!listening.current) return;
    listening.current = false;
    setTalking(false);
    const released = performance.now();
    stopAt.current = Date.now();
    // 放開後再送一小段聲音，讓語音辨識判斷這句話結束
    await new Promise((r) => setTimeout(r, 1200));
    if (mic.current) mic.current.muted = true;
    if (recorder.current) recorder.current.paused = true;
    if (answerRef.current.trim()) await submit(released);
    else setErr("沒有聽到你的回答。可以再按一次說話，或直接在框裡打字。");
  }

  // 語音模式：按住空白鍵回答
  useEffect(() => {
    if (phase !== "running" || cfg.mode !== "voice") return;
    const typing = (e: KeyboardEvent) => (e.target as HTMLElement)?.tagName === "TEXTAREA" || (e.target as HTMLElement)?.tagName === "INPUT";
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !e.repeat && !typing(e)) {
        e.preventDefault();
        startTalk();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing(e)) {
        e.preventDefault();
        void stopTalk();
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  });

  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const left = cfg.minutes * 60 - elapsed;
  const latestCard = cards[cards.length - 1] ?? null;

  if (phase === "setup")
    return (
      <main className="mx-auto max-w-3xl px-6 py-10" data-testid="mock-setup" data-ready={hydrated ? "1" : "0"}>
        <nav className="text-sm text-muted">
          <Link href={`/app/jobs/${job.id}`} className="hover:underline">
            ← {job.company}・{job.title}
          </Link>
        </nav>
        <p className="folio mt-6">Mock interview</p>
        <h1 className="serif mt-1 text-3xl font-bold">{retry ? "重練這題" : "模擬面試"}</h1>
        {retry && (
          <p className="mt-3 rounded border border-brass/40 bg-brass/5 p-4" data-testid="retry-question">
            {retry}
          </p>
        )}
        {resume && (
          <div className="panel mt-6 flex flex-wrap items-center justify-between gap-3 p-4" data-testid="resume-box">
            <span>你有一場進行中的模擬面試（{resume.transcript.length} 段對話）。</span>
            <span className="flex gap-2">
              <button className="btn btn-brass !min-h-9" onClick={resumeSession} data-testid="resume-mock">
                回到這一場
              </button>
              <button
                className="btn btn-ghost !min-h-9"
                onClick={async () => {
                  await fetch(`/api/mock/${resume.sessionId}/turn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ end: true }) });
                  router.push(`/app/sessions/${resume.sessionId}?from=mock`);
                }}
              >
                結束並看報告
              </button>
            </span>
          </div>
        )}
        <div className="panel mt-6 grid gap-5 p-6 sm:grid-cols-2">
          {!retry && (
            <div>
              <label className="label" htmlFor="m-type">面試類型</label>
              <select id="m-type" className="field" value={cfg.type} onChange={(e) => setCfg({ ...cfg, type: e.target.value })}>
                {Object.entries(T.mockType).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <span className="label">長度</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="長度">
              {(retry ? [5] : [10, 20, 30]).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={cfg.minutes === m} disabled={m > maxMinutes} className={`btn !px-2 whitespace-nowrap !min-h-9 flex-1 ${cfg.minutes === m ? "btn-primary" : "btn-ghost"}`} onClick={() => setCfg({ ...cfg, minutes: m })}>
                  {m} 分鐘
                </button>
              ))}
            </div>
            {maxMinutes < 30 && !retry && <p className="mt-1 text-xs text-muted">你的方案這一場最多 {maxMinutes} 分鐘。</p>}
          </div>
          <div>
            <label className="label" htmlFor="m-diff">難度</label>
            <select id="m-diff" className="field" value={cfg.difficulty} onChange={(e) => setCfg({ ...cfg, difficulty: e.target.value })}>
              {Object.entries(T.difficulty).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="m-style">面試官風格</label>
            <select id="m-style" className="field" value={cfg.style} onChange={(e) => setCfg({ ...cfg, style: e.target.value })}>
              {Object.entries(T.mockStyle).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className="label">回答方式</span>
            <div className="flex gap-2" role="radiogroup" aria-label="回答方式">
              {(["text", "voice"] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={cfg.mode === m} className={`btn !min-h-9 flex-1 ${cfg.mode === m ? "btn-primary" : "btn-ghost"}`} onClick={() => setCfg({ ...cfg, mode: m })}>
                  {m === "text" ? "文字" : "語音"}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 self-end text-sm">
            <input type="checkbox" checked={cfg.assist} onChange={(e) => setCfg({ ...cfg, assist: e.target.checked })} data-testid="assist-toggle" />
            同時開啟協助視窗（練習一邊聽、一邊看提示、一邊回答）
          </label>
        </div>
        {maxMinutes <= 0 && <p className="mt-4 text-rust">模擬面試的額度已用完。<Link href="/pricing" className="underline">看方案</Link></p>}
        {err && (
          <p className="mt-4 text-rust" role="alert">
            {err}
          </p>
        )}
        <button className="btn btn-brass mt-6" onClick={start} disabled={busy || !hydrated} data-testid="start-mock">
          {busy ? "準備中…" : "開始模擬面試"}
        </button>
        <p className="mt-3 text-sm text-muted">面試進行中不會給回饋，結束後產生檢討報告。</p>
      </main>
    );

  return (
    <main className={`grid min-h-[calc(100dvh-4rem)] ${cfg.assist ? "lg:grid-cols-[1fr_440px]" : ""}`} data-testid="mock-running" data-mode={cfg.mode} data-phase={phase}>
      <section className="mx-auto flex w-full max-w-3xl flex-col px-6 py-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-4">
          <div>
            <span className="stamp text-brass">{T.sessionKind.mock}</span>
            <span className="ml-3 text-sm text-muted">
              {T.mockType[cfg.type] ?? ""}・{cfg.mode === "voice" ? "語音" : "文字"}
            </span>
          </div>
          <span className={`font-mono text-sm ${left < 60 ? "text-rust" : "text-muted"}`} data-testid="mock-timer">
            {left > 0 ? `剩 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "時間到，面試官會收尾"}
          </span>
          <button
            className="btn btn-ghost !min-h-9 text-sm"
            disabled={busy || phase === "finishing" || !sessionId}
            data-testid="end-mock"
            onClick={async () => {
              if (!sessionId || !confirm("提早結束並產生報告？")) return;
              setPhase("finishing");
              await turn(sessionId, { answer: answerRef.current.trim() || undefined, end: true });
            }}
          >
            {phase === "finishing" ? "產生報告中…" : "結束並看報告"}
          </button>
        </header>
        <ol className="flex-1 space-y-4 overflow-y-auto py-6" data-testid="mock-chat">
          {msgs.map((m, i) => (
            <li key={`${m.seq}-${i}`} className={`flex ${m.speaker === "self" ? "justify-end" : "justify-start"}`} data-speaker={m.speaker}>
              <p className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-4 py-3 leading-7 ${m.speaker === "self" ? "bg-ink text-chalk" : "panel"}`}>{m.text}</p>
            </li>
          ))}
          {busy && <li className="text-sm text-muted">面試官思考中…</li>}
          <div ref={chatEnd} />
        </ol>
        <audio ref={audioRef} controls={!!audioUrl} className={audioUrl ? "mb-3 w-full" : "hidden"} data-testid="tts-audio" />
        {err && (
          <p className="mb-2 text-sm text-rust" role="alert">
            {err}
          </p>
        )}
        <div className="border-t border-rule pt-4">
          {cfg.mode === "voice" && (
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <button className={`btn ${talking ? "btn-danger" : "btn-brass"}`} onClick={() => (talking ? void stopTalk() : startTalk())} disabled={busy || phase === "finishing"} data-testid="talk-toggle" aria-pressed={talking}>
                {talking ? "回答完畢" : "開始回答"}
              </button>
              <span className="text-sm text-muted">{talking ? "正在聽…說完按「回答完畢」或放開空白鍵" : "按住空白鍵說話，放開就送出；也可以點按鈕切換"}</span>
              {partial && <span className="text-sm text-ink-2">{partial}</span>}
            </div>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <textarea
              className="field leading-7"
              rows={cfg.mode === "voice" ? 3 : 4}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder={cfg.mode === "voice" ? "辨識出的回答會出現在這裡，可以修改後送出" : "輸入你的回答"}
              aria-label="你的回答"
              data-testid="mock-answer"
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            <button className="btn btn-primary shrink-0 self-end" disabled={busy || !answer.trim() || phase === "finishing"} data-testid="mock-send">
              送出
            </button>
          </form>
          <p className="mt-2 text-xs text-muted">⌘／Ctrl＋Enter 送出</p>
        </div>
      </section>
      {cfg.assist && (
        <aside className="night border-l border-night-3 p-6" data-testid="assist-panel">
          <p className="text-xs tracking-wider text-[#8b95a5]">協助視窗・和正式面試相同的提示</p>
          <div className="mt-4">{latestCard ? <PromptCard key={latestCard.id} card={latestCard} mode={displayMode} zhAssist={zhAssist} compact /> : <p className="text-[#8b95a5]">面試官提問後，提示會出現在這裡。</p>}</div>
        </aside>
      )}
    </main>
  );
}
