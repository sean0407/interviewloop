"use client";
// 模擬面試：開場設定 → 文字或語音對話（面試中不給回饋）→ 時間到自然收尾 → 檢討報告。
// 可同時開啟「協助視窗」，用和正式面試相同的提示流程練習一邊聽、一邊看、一邊回答。
import { arrows } from "@/components/arrows";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { T } from "@/copy/zh";
import { createClient } from "@/lib/supabase/client";
import { RealtimeClient } from "@/lib/realtime-client";
import { ChannelCapture, CaptureError } from "@/lib/audio-capture";
import { OwnRecorder, finishOwnRecording } from "@/lib/own-recorder";
import { ConfirmButton } from "@/components/ConfirmButton";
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
    type: job.language === "en" ? "english" : "behavioral",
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

  useEffect(() => {
    cfgRef.current = cfg;
  }, [cfg]);
  useEffect(() => {
    answerRef.current = answer;
  }, [answer]);
  useEffect(() => {
    // 捲到整頁底部：捲到清單尾端的話，最後一句會被貼底的輸入框蓋住
    window.scrollTo(0, document.documentElement.scrollHeight);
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
      const r = await fetch(`/api/mock/${sid}/turn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
      const b = (await r?.json().catch(() => ({}))) ?? {};
      setBusy(false);
      if (!r?.ok) {
        if (b.done) router.push(`/app/sessions/${sid}?from=mock`);
        if (body.answer) setAnswer((a) => a || body.answer!); // 沒送成功就把打好的回答放回框裡
        if (body.end) setPhase("running");
        setErr(b.error ?? (body.answer || body.end ? "沒有送出去。請確認網路後再按一次。" : "面試官還沒開口。請確認網路後再試一次。"));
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
    }).catch(() => null);
    const b = (await r?.json().catch(() => ({}))) ?? {};
    setBusy(false);
    if (!r?.ok) {
      setErr(b.error ?? "沒有開始成功，請再按一次。");
      if (r?.status === 402) router.push(`/pricing?reason=${encodeURIComponent(b.reason ?? "")}`);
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
    // 在輸入框、面板和其他按鈕上，空白鍵維持原本的用途
    const typing = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      return !el?.closest("[data-testid=talk-toggle]") && !!el?.closest("textarea,input,select,button,a,summary,audio,dialog");
    };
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

  const opt = (label: string, options: [string, string, boolean?][], value: string, onPick: (v: string) => void) => (
    <div>
      <span className="label">{label}</span>
      <div className="flex flex-wrap gap-2" role="radiogroup" onKeyDown={arrows} aria-label={label}>
        {options.map(([k, text, off]) => (
          <button key={k} type="button" role="radio" aria-checked={value === k} disabled={off} className="choice" onClick={() => onPick(k)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );

  if (phase === "setup")
    return (
      <main id="main" className="page" data-testid="mock-setup" data-ready={hydrated ? "1" : "0"}>
        <Link href={`/app/jobs/${job.id}`} className="link">
          {job.company}　{job.title}
        </Link>
        <h1 className="title mt-2">{retry ? "重練這題" : "模擬面試"}</h1>
        {retry && (
          <p className="mt-4 max-w-3xl text-xl font-bold leading-9" data-testid="retry-question">
            {retry}
          </p>
        )}
        {resume && (
          <section className="mt-6 bg-hi p-5 sm:p-8" data-testid="resume-box">
            <h2 className="display text-2xl">有一場還沒結束</h2>
            <p className="mt-1">已經談了 {resume.transcript.length} 段。</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button className="btn" onClick={resumeSession} data-testid="resume-mock">
                回到這一場
              </button>
              <button
                className="btn btn-line"
                onClick={async () => {
                  await fetch(`/api/mock/${resume.sessionId}/turn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ end: true }) });
                  router.push(`/app/sessions/${resume.sessionId}?from=mock`);
                }}
              >
                結束，看報告
              </button>
            </div>
          </section>
        )}
        <div className="mt-8 grid max-w-4xl gap-x-12 gap-y-7 md:grid-cols-2">
          {!retry && (
            <div className="md:col-span-2">
              <label className="label" htmlFor="m-type">面試類型</label>
              <select id="m-type" className="field max-w-md" value={cfg.type} onChange={(e) => setCfg({ ...cfg, type: e.target.value })}>
                {Object.entries(T.mockType).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          )}
          {opt("回答方式", [["text", "文字"], ["voice", "語音"]], cfg.mode, (v) => setCfg({ ...cfg, mode: v as Config["mode"] }))}
          {opt("長度", (retry ? [5] : [10, 20, 30]).map((m) => [String(m), `${m} 分鐘`, m > maxMinutes]), String(cfg.minutes), (v) => setCfg({ ...cfg, minutes: Number(v) }))}
          {opt("難度", Object.entries(T.difficulty) as [string, string][], cfg.difficulty, (v) => setCfg({ ...cfg, difficulty: v }))}
          {opt("面試官", Object.entries(T.mockStyle) as [string, string][], cfg.style, (v) => setCfg({ ...cfg, style: v }))}
          <label className="flex min-h-11 items-center gap-3 font-bold md:col-span-2">
            <input type="checkbox" checked={cfg.assist} onChange={(e) => setCfg({ ...cfg, assist: e.target.checked })} data-testid="assist-toggle" />
            練習時也顯示提示
          </label>
        </div>
        {maxMinutes < 30 && maxMinutes > 0 && !retry && <p className="mt-4 text-muted">這一場最多 {maxMinutes} 分鐘。</p>}
        {maxMinutes <= 0 && (
          <p className="note note-bad mt-6">
            模擬面試的時間用完了。<Link href="/pricing?reason=quota_mock" className="underline underline-offset-4">怎麼增加時間</Link>
          </p>
        )}
        {err && (
          <p className="note note-bad mt-6" role="alert">
            {err}
          </p>
        )}
        <button className={`btn mt-8 ${resume ? "" : "btn-hi"}`} onClick={start} disabled={busy || !hydrated} aria-busy={busy} data-testid="start-mock">
          {busy ? "準備中…" : retry ? "開始重練" : "開始模擬面試"}
        </button>
      </main>
    );

  const finishing = phase === "finishing";
  return (
    <main id="main" className={`flex min-h-[calc(100dvh-4.5rem)] flex-col lg:grid ${cfg.assist ? "lg:grid-cols-[1fr_minmax(22rem,34%)]" : ""}`} data-testid="mock-running" data-mode={cfg.mode} data-phase={phase}>
      <h1 className="sr-only">模擬面試</h1>
      <section className="gutter mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col py-4">
        <div className="flex items-center justify-between gap-3">
          <p className={`font-bold tabular-nums ${left < 60 ? "text-bad" : ""}`} data-testid="mock-timer">
            {left > 0 ? `剩 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "時間到，面試官會收尾"}
          </p>
          <ConfirmButton
            className="btn btn-line btn-sm shrink-0"
            title="結束模擬面試？"
            detail="已經回答的部分會產生報告。"
            yes="結束，看報告"
            danger={false}
            disabled={busy || finishing || !sessionId}
            testId="end-mock"
            onConfirm={async () => {
              if (!sessionId) return;
              setPhase("finishing");
              await turn(sessionId, { answer: answerRef.current.trim() || undefined, end: true });
            }}
          >
            {finishing ? "整理報告中…" : "結束"}
          </ConfirmButton>
        </div>
        <ol className="flex-1 space-y-5 py-6" data-testid="mock-chat" aria-live="polite">
          {msgs.map((m, i) => (
            <li key={`${m.seq}-${i}`} className={m.speaker === "self" ? "flex justify-end" : ""} data-speaker={m.speaker}>
              <p className={`arrive whitespace-pre-wrap ${m.speaker === "self" ? "panel max-w-[85%] px-4 py-3" : "max-w-[34em] text-xl font-bold leading-9"}`}>{m.text}</p>
            </li>
          ))}
          {busy && <li className="text-muted">面試官正在想…</li>}
        </ol>
        <audio ref={audioRef} controls={!!audioUrl} className={audioUrl ? "mb-3 w-full" : "hidden"} data-testid="tts-audio" />
        {err && (
          <p className="note note-bad mb-3" role="alert">
            {err}{" "}
            {msgs.length === 0 && sessionId && !busy && <button className="link" onClick={() => void turn(sessionId, {})}>再試一次</button>}
          </p>
        )}
        <div className="sticky bottom-0 bg-paper pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
          {cfg.mode === "voice" && (
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <button className={`btn ${talking ? "" : "btn-hi"}`} onClick={() => (talking ? void stopTalk() : startTalk())} disabled={busy || finishing} data-testid="talk-toggle" aria-pressed={talking}>
                {talking ? "說完了" : "開始回答"}
              </button>
              <span className="min-w-0 flex-1 text-muted">{partial || (talking ? "正在聽…" : "也可以按住空白鍵說話")}</span>
            </div>
          )}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <textarea
              className="field min-w-0 flex-1"
              rows={3}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder={cfg.mode === "voice" ? "你說的話會出現在這裡" : "像平常講話一樣回答"}
              aria-label="你的回答"
              data-testid="mock-answer"
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            <button className={`btn shrink-0 ${cfg.mode === "voice" ? "" : "btn-hi"}`} disabled={busy || !answer.trim() || finishing} data-testid="mock-send">
              送出
            </button>
          </form>
        </div>
      </section>
      {cfg.assist && (
        <aside className="night sticky top-0 z-10 order-first max-h-[42dvh] overflow-y-auto p-5 lg:static lg:order-none lg:max-h-none lg:overflow-visible lg:p-8" tabIndex={0} data-testid="assist-panel" aria-label="提示">
          <div className="lg:sticky lg:top-8">{latestCard ? <PromptCard key={latestCard.id} card={latestCard} mode={displayMode} zhAssist={zhAssist} compact /> : <p className="text-dim">面試官提問後，提示會出現在這裡。</p>}</div>
        </aside>
      )}
    </main>
  );
}
