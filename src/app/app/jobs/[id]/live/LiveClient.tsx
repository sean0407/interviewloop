"use client";
// 正式面試即時協助（網頁版）。流程：使用規範 → 設備測試（兩條聲音）→ 待命與提示 → 結束產生報告。
import { attempt } from "@/components/attempt";
import { arrows } from "@/components/arrows";
import { sayError } from "@/core/say-error";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { T } from "@/copy/zh";
import { createClient } from "@/lib/supabase/client";
import { RealtimeClient, type ConnState } from "@/lib/realtime-client";
import { OwnRecorder, finishOwnRecording } from "@/lib/own-recorder";
import { ChannelCapture, CaptureError, HEARD_RMS, levelPct, listInputs, primeMicPermission, type CaptureSource } from "@/lib/audio-capture";
import { FinalizedList, PromptCard, type DisplayMode } from "@/components/PromptCard";
import type { Card, Segment } from "@/core/live/engine";
import type { CodeLanguage } from "@/core/ai/schemas";
import { acceptLiveRules, updateSettings } from "@/app/app/settings/actions";
import { useDesktop } from "@/lib/desktop";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Sheet } from "@/components/Sheet";
import { CodePanel } from "./CodePanel";
import { PhonePanel } from "./PhonePanel";

type Job = { id: string; company: string; title: string; language: "zh" | "en" };
export type LiveResume = { sessionId: string; startedAt: string };
type Status = { stt: "ok" | "down"; ai: "ok" | "down"; paused: boolean; auto: boolean };
type Phase = "rules" | "setup" | "starting" | "live" | "ending";
type Tab = "cue" | "finalized" | "code" | "phone" | "transcript";
type Place = "browser" | "app" | "phone";
const SRC_KEY = "il-live-src"; // 這個分頁上次用的聲音來源，重新整理後接回同一場時沿用

const END_WAIT_MS = 8000;

export function LiveClient({
  job,
  finalizedCount,
  remainingSeconds,
  initialSettings,
  rulesAccepted,
  resume,
}: {
  job: Job;
  finalizedCount: number;
  remainingSeconds: number;
  initialSettings: { displayMode: DisplayMode; zhAssist: boolean; saveOwnAudio: boolean };
  rulesAccepted: boolean;
  resume: LiveResume | null;
}) {
  const router = useRouter();
  const desktop = useDesktop();
  const [phase, setPhase] = useState<Phase>(rulesAccepted ? "setup" : "rules");
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [conn, setConn] = useState<{ state: ConnState; attempt: number }>({ state: "connecting", attempt: 0 });
  const [status, setStatus] = useState<Status>({ stt: "ok", ai: "ok", paused: false, auto: true });
  const [segments, setSegments] = useState<Segment[]>([]);
  const [partial, setPartial] = useState<{ other: string; self: string }>({ other: "", self: "" });
  const [cards, setCards] = useState<Card[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [finalized, setFinalized] = useState<{ question: string; answer: string }[]>([]);
  const [tab, setTab] = useState<Tab>("cue");
  const [displayMode, setDisplayMode] = useState<DisplayMode>(initialSettings.displayMode);
  const [zhAssist, setZhAssist] = useState(initialSettings.zhAssist);
  const [notice, setNotice] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [typed, setTyped] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [more, setMore] = useState(false);
  const [typing, setTyping] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [codeLang, setCodeLang] = useState<CodeLanguage>("python");
  const [problemRead, setProblemRead] = useState<{ text: string; confidence: string } | null>(null);
  const [finFilter, setFinFilter] = useState("");

  const rt = useRef<RealtimeClient | null>(null);
  const recorder = useRef<OwnRecorder | null>(null);
  const lastSeq = useRef(0);
  const newestCard = useRef(0); // 最新一張提示卡的順序；舊卡逐句更新時不搶走畫面
  const startedAt = useRef<number>(0);
  const typedRef = useRef<HTMLInputElement>(null);
  const capOther = useRef<ChannelCapture | null>(null);
  const capSelf = useRef<ChannelCapture | null>(null);

  // ---------- 設備測試 ----------
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [otherSrc, setOtherSrc] = useState<CaptureSource>({ kind: "none" });
  const [selfSrc, setSelfSrc] = useState<CaptureSource>({ kind: "none" });
  const [levels, setLevels] = useState({ other: 0, self: 0 });
  const heardAt = useRef({ other: 0, self: 0 });
  const [heard, setHeard] = useState({ other: false, self: false });
  const [capErr, setCapErr] = useState<{ other: string | null; self: string | null }>({ other: null, self: null });
  const [permAsked, setPermAsked] = useState(false);
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [clearedCode, setClearedCode] = useState(-1); // 按過「換下一題」的程式題不再顯示

  useEffect(() => {
    capOther.current = new ChannelCapture(0, null, (r) => onLevel("other", r), () => setCapErr((e) => ({ ...e, other: "對方的聲音斷了：分享已經停止。" })));
    capSelf.current = new ChannelCapture(1, null, (r) => onLevel("self", r), () => setCapErr((e) => ({ ...e, self: "你的麥克風斷了。" })));
    const iv = setInterval(() => {
      const now = Date.now();
      setHeard({ other: now - heardAt.current.other < 2500, self: now - heardAt.current.self < 2500 });
    }, 300);
    return () => {
      clearInterval(iv);
      if (endTimer.current) clearTimeout(endTimer.current);
      capOther.current?.stop();
      capSelf.current?.stop();
      rt.current?.close();
    };
  }, []);

  const levelRaf = useRef({ other: 0, self: 0 });
  function onLevel(ch: "other" | "self", rms: number) {
    if (rms > HEARD_RMS) heardAt.current[ch] = Date.now();
    levelRaf.current[ch] = rms;
  }
  useEffect(() => {
    let id = 0;
    const loop = () => {
      setLevels({ ...levelRaf.current });
      id = window.setTimeout(loop, 120);
    };
    loop();
    return () => clearTimeout(id);
  }, []);

  async function askPermission() {
    setError(null);
    try {
      await primeMicPermission();
      const list = await listInputs();
      setInputs(list);
      setPermAsked(true);
      // 預設：自己用系統預設麥克風
      const def = list.find((d) => d.deviceId === "default") ?? list[0];
      if (def) await chooseSelf({ kind: "device", deviceId: def.deviceId });
    } catch (e) {
      setError(e instanceof CaptureError ? e.message : "瀏覽器沒有麥克風權限。請在網址列左側允許麥克風，再按一次。");
    }
  }

  const srcRef = useRef<{ other: CaptureSource; self: CaptureSource }>({ other: { kind: "none" }, self: { kind: "none" } });
  async function chooseOther(src: CaptureSource) {
    srcRef.current.other = src;
    setOtherSrc(src);
    setCapErr((e) => ({ ...e, other: null }));
    heardAt.current.other = 0;
    try {
      await capOther.current!.start(src);
    } catch (e) {
      setCapErr((x) => ({ ...x, other: sayError(e, "收不到這個來源，請換一個再試。") }));
      srcRef.current.other = { kind: "none" };
      setOtherSrc({ kind: "none" });
    }
  }
  async function chooseSelf(src: CaptureSource) {
    srcRef.current.self = src;
    setSelfSrc(src);
    setCapErr((e) => ({ ...e, self: null }));
    heardAt.current.self = 0;
    try {
      await capSelf.current!.start(src);
    } catch (e) {
      setCapErr((x) => ({ ...x, self: sayError(e, "收不到這支麥克風，請換一支再試。") }));
      setSelfSrc({ kind: "none" });
    }
  }

  const otherOk = otherSrc.kind === "none" ? null : heard.other;
  const selfOk = selfSrc.kind === "none" ? null : heard.self;
  const canStart = (otherSrc.kind !== "none" || selfSrc.kind !== "none") && otherOk !== false && selfOk !== false;
  const ownAudioAllowed = initialSettings.saveOwnAudio && otherSrc.kind === "tab" && selfSrc.kind !== "none";

  // ---------- 即時連線 ----------
  const onMessage = useCallback(
    (m: Record<string, unknown> & { type: string }) => {
      switch (m.type) {
        case "ready": {
          const segs = (m.transcript as Segment[]) ?? [];
          setSegments((prev) => mergeSegs(prev, segs));
          for (const s of segs) lastSeq.current = Math.max(lastSeq.current, s.seq);
          const cs = (m.cards as Card[]) ?? [];
          setCards((prev) => {
            const map = new Map(prev.map((c) => [c.id, c]));
            for (const c of cs) map.set(c.id, c);
            return [...map.values()].sort((a, b) => a.seq - b.seq);
          });
          const latest = cs[cs.length - 1];
          if (latest && latest.seq > newestCard.current) setCurrentId(latest.id);
          // 以伺服器為準：伺服器重啟後編號可能退回，不重設會把之後的新卡當成舊卡
          newestCard.current = latest?.seq ?? 0;
          setFinalized((m.finalized as { question: string; answer: string }[]) ?? []);
          setStatus(m.status as Status);
          if ((m.status as Status).stt === "down") setTyping(true);
          if (!m.codeProblem) setClearedCode(cs.filter((c) => c.content.code).at(-1)?.seq ?? 0); // 接回時，已經換掉的程式題不再顯示
          if (m.testFaults) (window as unknown as { __il?: unknown }).__il = { send: (x: Record<string, unknown>) => rt.current?.send(x) };
          break;
        }
        case "transcript": {
          const seg = m.seg as Segment;
          lastSeq.current = Math.max(lastSeq.current, seg.seq);
          setSegments((prev) => mergeSegs(prev, [seg]));
          setPartial((p) => ({ ...p, [seg.speaker]: "" }));
          break;
        }
        case "partial":
          setPartial((p) => ({ ...p, [m.speaker as string]: String(m.text ?? "") }));
          break;
        case "card": {
          const c = m.card as Card;
          setCards((prev) => {
            const i = prev.findIndex((x) => x.id === c.id);
            if (i >= 0) {
              const n = prev.slice();
              n[i] = c;
              return n;
            }
            return [...prev, c].sort((a, b) => a.seq - b.seq);
          });
          if (c.seq <= newestCard.current) break;
          newestCard.current = c.seq;
          setCurrentId(c.id);
          setDetecting(false);
          if (c.source === "code") setTab((t) => (t === "code" ? "code" : "cue"));
          else setTab("cue");
          break;
        }
        case "status":
          if (m.stt === "down") setTyping(true); // 聽不到時直接給輸入框
          setStatus({ stt: m.stt as Status["stt"], ai: m.ai as Status["ai"], paused: Boolean(m.paused), auto: Boolean(m.auto) });
          break;
        case "question_detected":
          setDetecting(true);
          break;
        case "notice":
          setNotice(String(m.message));
          break;
        case "problem_read":
          setProblemRead({ text: String(m.text), confidence: String(m.confidence ?? "") });
          break;
        case "ended": {
          if (endTimer.current) clearTimeout(endTimer.current);
          setPhase("ending");
          const rec = recorder.current;
          recorder.current = null;
          void finishOwnRecording(rec, String(m.sessionId)).finally(() => {
            stopCapture();
            router.push(`/app/sessions/${m.sessionId}?from=live`);
          });
          break;
        }
        case "auth_failed":
          setError("無法驗證登入狀態，請重新整理頁面。");
          break;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function stopCapture() {
    capOther.current?.stop();
    capSelf.current?.stop();
  }

  async function start(back: LiveResume | null = null) {
    setError(null);
    setPhase("starting");
    let sid = back?.sessionId ?? "";
    if (!back) {
      const res = await fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobId: job.id, kind: "live", language: job.language }) }).catch(() => null);
      const body = await res?.json().catch(() => ({}));
      if (!res?.ok) {
        setPhase("setup");
        setError(body?.error ?? "連不上伺服器，請確認網路後再按一次。");
        if (res?.status === 402) router.push(`/pricing?reason=${encodeURIComponent(body.reason ?? "")}`);
        return;
      }
      sid = body.sessionId as string;
    }
    sessionStorage.setItem(SRC_KEY, JSON.stringify(srcRef.current));
    setSessionId(sid);
    startedAt.current = back ? new Date(back.startedAt).getTime() : Date.now();
    setElapsed(Math.max(0, Math.floor((Date.now() - startedAt.current) / 1000)));
    const supabase = createClient();
    const client = new RealtimeClient({
      hello: async () => {
        const { data } = await supabase.auth.getSession();
        return { role: "host", token: data.session?.access_token ?? "", sessionId: sid, lastSeq: lastSeq.current };
      },
      onMessage,
      onState: (state, attempt) => setConn({ state, attempt }),
    });
    rt.current = client;
    const sink = (buf: Uint8Array) => client.sendBinary(buf);
    capOther.current!.setSink(sink);
    capSelf.current!.setSink(sink);
    client.connect();
    // 只錄自己的麥克風，且只在設定開啟、對方的聲音是從分頁／系統聲音另外擷取時。
    // 對方聲音來自麥克風類裝置（同一個房間、喇叭外放）或沒有擷取時，麥克風很可能同時收到對方，這場不錄。
    if (!back && ownAudioAllowed && capSelf.current?.stream) {
      const rec = new OwnRecorder();
      if (rec.start(capSelf.current.stream)) recorder.current = rec;
    }
    setPhase("live");
  }

  /** 重新整理或不小心關掉後接回同一場：先接回畫面，再把聲音接起來。聲音接不起來也不擋提示 */
  async function goBack(back: LiveResume) {
    let saved: { other: CaptureSource; self: CaptureSource } | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(SRC_KEY) ?? "null");
    } catch {
      saved = null;
    }
    // 分享分頁的聲音一定要在按下按鈕的當下開口要，所以排在連線前
    const audio = Promise.all([chooseOther(saved?.other ?? { kind: "none" }), chooseSelf(saved?.self ?? { kind: "device" })]);
    await start(back);
    await audio;
    if (!saved || saved.other.kind === "none") setCapErr((e) => ({ ...e, other: e.other ?? "還沒接上對方的聲音。" }));
  }

  useEffect(() => {
    if (phase !== "live") return;
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [phase]);

  useEffect(() => {
    if (capOther.current) capOther.current.muted = muted;
    if (capSelf.current) capSelf.current.muted = muted;
    if (recorder.current) recorder.current.paused = muted;
  }, [muted]);

  const send = (m: Record<string, unknown>): boolean => {
    const ok = rt.current?.send(m) ?? false;
    if (!ok) setNotice("連線斷了，正在重新連線。連上後再按一次。");
    return ok;
  };

  const manual = useCallback(() => {
    if (!rt.current?.send({ type: "manual_trigger" })) setNotice("連線斷了，正在重新連線。連上後再按一次。");
    else setDetecting(true);
  }, []);

  // 快捷鍵：⌥Q（Windows 為 Alt+Q）手動觸發提示
  useEffect(() => {
    if (phase !== "live") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.code === "KeyQ") {
        e.preventDefault();
        manual();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, manual]);

  async function end() {
    if (!sessionId) return;
    setMore(false);
    setPhase("ending");
    const wasMuted = muted;
    setMuted(true); // 按下就停止收音；沒結束成功再接回來
    const viaHttp = async () => {
      const r = await fetch(`/api/sessions/${sessionId}/end`, { method: "POST" }).catch(() => null);
      if (!r?.ok) {
        setMuted(wasMuted);
        setPhase("live");
        setNotice("沒有結束成功，請確認網路後再按一次「結束面試」。");
        return;
      }
      rt.current?.close();
      const rec = recorder.current;
      recorder.current = null;
      await finishOwnRecording(rec, sessionId);
      stopCapture();
      router.push(`/app/sessions/${sessionId}?from=live`);
    };
    // 網路剛斷時，連線要過一陣子才知道；等不到回覆就改走備援路徑，不會卡在「正在整理」
    if (rt.current?.send({ type: "end" })) endTimer.current = setTimeout(() => void viaHttp(), END_WAIT_MS);
    else await viaHttp();
  }

  async function keep(patch: Parameters<typeof updateSettings>[0], undo: () => void) {
    const r = await attempt(() => updateSettings(patch), "連線中斷。");
    if (!r.error) return;
    undo();
    setNotice("這個設定沒有存到，請再選一次。");
  }
  async function setMode(m: DisplayMode) {
    const old = displayMode;
    setDisplayMode(m);
    await keep({ display_mode: m }, () => setDisplayMode(old));
  }
  async function setZh(v: boolean) {
    setZhAssist(v);
    await keep({ zh_assist: v }, () => setZhAssist(!v));
  }

  const current = useMemo(() => cards.find((c) => c.id === currentId) ?? cards[cards.length - 1] ?? null, [cards, currentId]);
  const codeCard = useMemo(() => [...cards].reverse().find((c) => c.content.code && c.seq > clearedCode) ?? null, [cards, clearedCode]);

  // 換題或換畫面時從頭看起，大字不會留在捲過去的地方（逐字稿自己會捲到最新）
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tab !== "transcript") main.current?.scrollTo(0, 0);
  }, [current?.id, tab]);

  // ---------- 畫面 ----------
  if (phase === "rules")
    return (
      <Shell job={job}>
        <div className="gutter mx-auto w-full max-w-4xl py-10">
          <h1 className="title">{T.liveRules.title}</h1>
          <ul className="mt-6" data-testid="live-rules">
            {T.liveRules.items.map((t, i) => (
              <li key={i} className="rule py-4 text-lg">{t}</li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              className="btn btn-hi"
              onClick={async () => {
                const r = await acceptLiveRules();
                if (r.error) setError(r.error);
                else setPhase("setup");
              }}
            >
              {T.liveRules.accept}
            </button>
            <Link href="/terms" className="link">看完整條款</Link>
          </div>
          {error && <p className="mt-4 text-bad" role="alert">{error}</p>}
        </div>
      </Shell>
    );

  if (phase === "setup" || phase === "starting") {
    const starting = phase === "starting";
    return (
      <Shell job={job}>
        <div className="gutter mx-auto w-full max-w-5xl py-8">
          {resume && (
            <section className="mb-10 bg-hi p-5 text-ink sm:p-8" data-testid="live-resume">
              <h2 className="display text-2xl">面試還在進行</h2>
              <p className="mt-1">剛才的提示和逐字稿都還在。</p>
              <button className="btn mt-4" disabled={starting} aria-busy={starting} onClick={() => void goBack(resume)} data-testid="resume-live">
                {starting ? "接回中…" : "回到這一場"}
              </button>
            </section>
          )}
          <h1 className="title">{resume ? "或開始新的一場" : "先試聲音"}</h1>
          {!permAsked ? (
            <button className="btn btn-hi mt-6" onClick={askPermission} data-testid="grant-mic">允許麥克風，開始測試</button>
          ) : (
            <div className="mt-6 grid gap-x-10 gap-y-8 md:grid-cols-2">
              <ChannelBox testId="channel-other" title="對方的聲音" level={levels.other} ok={otherOk} err={capErr.other} fix="請對方說句話，或播一段影片試試。">
                <div className="flex flex-wrap gap-2" role="radiogroup" onKeyDown={arrows} aria-label="在哪裡面試">
                  {(
                    [
                      ["browser", "瀏覽器"],
                      ["app", "會議軟體"],
                      ["phone", "電話"],
                    ] as [Place, string][]
                  ).map(([k, label]) => (
                    <button key={k} type="button" role="radio" aria-checked={place === k} className="choice flex-1" onClick={() => setPlace(k)}>
                      {label}
                    </button>
                  ))}
                </div>
                {place && <PlaceGuide place={place} desktop={!!desktop} onShare={() => void chooseOther({ kind: "tab" })} />}
                <label className="label mt-4" htmlFor="src-other">對方聲音來源</label>
                <select
                  id="src-other"
                  className="field"
                  value={otherSrc.kind === "device" ? `device:${otherSrc.deviceId}` : otherSrc.kind}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "tab") void chooseOther({ kind: "tab" });
                    else if (v === "none") void chooseOther({ kind: "none" });
                    else void chooseOther({ kind: "device", deviceId: v.slice(7) });
                  }}
                >
                  <option value="none">不收對方的聲音</option>
                  <option value="tab">{desktop ? "電腦播放的聲音" : "分享分頁或螢幕的聲音"}</option>
                  {inputs.map((d) => (
                    <option key={d.deviceId} value={`device:${d.deviceId}`}>
                      {d.label || "未命名裝置"}
                    </option>
                  ))}
                </select>
              </ChannelBox>
              <ChannelBox testId="channel-self" title="你的聲音" level={levels.self} ok={selfOk} err={capErr.self} fix="對著麥克風說句話試試。">
                <label className="label" htmlFor="src-self">你的麥克風</label>
                <select
                  id="src-self"
                  className="field"
                  value={selfSrc.kind === "device" ? `device:${selfSrc.deviceId}` : "none"}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "none") void chooseSelf({ kind: "none" });
                    else void chooseSelf({ kind: "device", deviceId: v.slice(7) });
                  }}
                >
                  <option value="none">不使用麥克風</option>
                  {inputs.map((d) => (
                    <option key={d.deviceId} value={`device:${d.deviceId}`}>
                      {d.label || "未命名麥克風"}
                    </option>
                  ))}
                </select>
              </ChannelBox>
            </div>
          )}
          <div className="mt-6 space-y-2 empty:hidden">
            {permAsked && otherSrc.kind === "none" && selfSrc.kind !== "none" && <p className="note">沒有收對方的聲音：面試時要自己打字輸入問題。</p>}
            {permAsked && selfSrc.kind === "none" && otherSrc.kind !== "none" && <p className="note">沒有使用麥克風：報告裡不會有你的回答。</p>}
            {permAsked && initialSettings.saveOwnAudio && selfSrc.kind !== "none" && otherSrc.kind !== "tab" && (
              <p className="note" data-testid="own-audio-skipped">麥克風可能同時錄到對方，所以這場不會保存錄音。</p>
            )}
            {error && <p className="note note-bad" role="alert">{error}</p>}
          </div>
          {permAsked && (
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
              <button className={`btn ${resume ? "btn-line" : "btn-hi"}`} disabled={!canStart || starting} aria-busy={starting} onClick={() => void start()} data-testid="start-live">
                {starting ? "開始中…" : "開始面試"}
              </button>
              <span className="text-dim">
                還可以用 {Math.max(0, Math.floor(remainingSeconds / 60))} 分鐘，已定稿 {finalizedCount} 題
              </span>
            </div>
          )}
        </div>
      </Shell>
    );
  }

  const remaining = remainingSeconds - elapsed;
  const hearing = (otherSrc.kind !== "none" && !capErr.other) || (selfSrc.kind !== "none" && !capErr.self);
  const heardLast = partial.other || (current ? "" : (segments.filter((x) => x.speaker === "other").at(-1)?.text ?? ""));
  const show = (t: Tab) => {
    setTab(t);
    setMore(false);
  };
  return (
    <Shell job={job} live>
      <div className="gutter flex items-center gap-2 py-2" data-testid="status-bar" data-stt={status.stt} data-ai={status.ai}>
        <p className="min-w-0 flex-1" data-testid="conn-status" data-state={conn.state}>
          <span className="font-bold">{conn.state === "open" ? (muted ? "已暫停" : status.stt === "down" ? "聽不到" : hearing ? "收音中" : "沒有收音") : conn.state === "ended" ? "已結束" : "連線中"}</span>{" "}
          <span className="tabular-nums text-dim" data-testid="elapsed">{fmt(elapsed)}</span>
        </p>
        <button className={`btn btn-sm ${muted ? "btn-hi" : "btn-line"}`} onClick={() => setMuted((v) => !v)} data-testid="mute">
          {muted ? "繼續" : "暫停"}
        </button>
        <button className="btn btn-line btn-sm" onClick={() => setMore(true)} aria-haspopup="dialog" data-testid="open-more">
          更多
        </button>
      </div>

      <div className="gutter space-y-2 empty:hidden">
        {conn.state === "reconnecting" && (
          <Banner testId="banner-reconnect">連線斷了，正在重新連線。逐字稿會自動接上。</Banner>
        )}
        {status.stt === "down" && <Banner bad testId="banner-stt">語音辨識暫時中斷。把面試官的問題打在下面，一樣會有提示。</Banner>}
        {capErr.other && status.stt !== "down" && (
          <Banner bad testId="banner-audio">
            {capErr.other}{" "}
            <button className="link" onClick={() => void chooseOther(place === "phone" ? { kind: "device" } : { kind: "tab" })}>重新接上</button>
          </Banner>
        )}
        {capErr.self && status.stt !== "down" && (
          <Banner bad testId="banner-mic">
            {capErr.self}{" "}
            <button className="link" onClick={() => void chooseSelf({ kind: "device" })}>重新接上麥克風</button>
          </Banner>
        )}
        {status.ai === "down" && (
          <Banner bad testId="banner-ai">
            提示暫時停了，你的定稿答案還能用。{" "}
            {tab !== "finalized" && (
              <button className="link" onClick={() => show("finalized")} data-testid="open-finalized">
                看定稿答案
              </button>
            )}
          </Banner>
        )}
        {notice && (
          <Banner testId="banner-notice">
            {notice}{" "}
            <button className="link" onClick={() => setNotice(null)}>知道了</button>
          </Banner>
        )}
      </div>

      {tab !== "cue" && (
        <div className="gutter pt-1">
          <button className="link" onClick={() => show("cue")}>回到提示</button>
        </div>
      )}
      <div ref={main} className="gutter min-h-0 flex-1 overflow-y-auto py-4" data-testid="live-main">
        {tab === "cue" && (
          <>
            {/* 太長時省略前面，看得到最新的字 */}
            <p className="min-h-7 truncate text-left text-dim [direction:rtl]" data-testid="heard" aria-hidden>
              <bdi dir="ltr">{heardLast}</bdi>
            </p>
            {current ? (
              <>
                <PromptCard key={current.id} card={current} mode={displayMode} zhAssist={zhAssist} onSolution={(id, l) => send({ type: "code_solution", cardId: id, language: l })} codeLanguage={codeLang} />
                {cards.length > 1 && (
                  <details className="group rule mt-10">
                    <summary className="flex min-h-14 items-center font-bold">前面問過的（{cards.length}）<span aria-hidden className="display ml-auto pl-4 text-2xl transition-transform group-open:rotate-45">＋</span></summary>
                    <ol className="pb-4" data-testid="card-history">
                      {[...cards].reverse().map((c) => (
                        <li key={c.id}>
                          <button className={`flex min-h-11 w-full items-center py-1 text-left ${c.id === current.id ? "font-bold" : "text-dim"}`} aria-current={c.id === current.id ? "true" : undefined} onClick={() => setCurrentId(c.id)}>
                            <span className="line-clamp-2">{c.question}</span>
                          </button>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </>
            ) : (
              <p className="cue mt-2" data-testid="standby">{detecting ? "聽到問題了…" : "等面試官問問題"}</p>
            )}
          </>
        )}
        {tab === "finalized" && (
          <div data-testid="finalized-tab">
            <h2 className="title">你的定稿答案</h2>
            <input className="field mt-4 max-w-xl" type="search" placeholder="找題目或答案" value={finFilter} onChange={(e) => setFinFilter(e.target.value)} aria-label="搜尋定稿答案" />
            <FinalizedList items={finalized} filter={finFilter} />
          </div>
        )}
        {tab === "code" && (
          <CodePanel
            language={codeLang}
            onLanguage={setCodeLang}
            problemRead={problemRead}
            card={codeCard}
            displayMode={displayMode}
            onSubmit={(p) => send({ type: "code_problem", ...p, language: codeLang })}
            onSolution={(id, l) => send({ type: "code_solution", cardId: id, language: l })}
            onClear={() => {
              if (!send({ type: "code_clear" })) return;
              setClearedCode(cards.filter((c) => c.content.code).at(-1)?.seq ?? 0);
              setProblemRead(null);
            }}
          />
        )}
        {tab === "phone" && sessionId && <PhonePanel sessionId={sessionId} />}
        <div className={tab === "transcript" ? "" : "hidden"}>
          <h2 className="title">逐字稿</h2>
          <Transcript segments={segments} partial={partial} shown={tab === "transcript"} />
        </div>
      </div>

      {typing ? (
        <form
          className="gutter flex gap-2 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            const t = typed.trim();
            if (!t) return;
            if (!send({ type: "typed_question", text: t })) return; // 沒送出去就留在框裡
            setTyped("");
            setDetecting(true);
          }}
        >
          <input ref={typedRef} className="field min-w-0 flex-1" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="面試官問了什麼？" aria-label="輸入問題" data-testid="typed-question" />
          <button className="btn btn-hi shrink-0" type="submit">提示</button>
          <button className="btn btn-line shrink-0" type="button" onClick={() => setTyping(false)}>收起</button>
        </form>
      ) : (
        <div className="gutter flex justify-center gap-2 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
          <button type="button" className="btn btn-hi max-w-[26rem] flex-1" onClick={manual} data-testid="manual-trigger">
            提示這一題
            <kbd className="hidden border-2 border-current px-1.5 text-sm lg:inline">{isMac() ? "⌥Q" : "Alt+Q"}</kbd>
          </button>
          <button
            type="button"
            className="btn btn-line shrink-0"
            data-testid="open-typing"
            onClick={() => {
              setTyping(true);
              requestAnimationFrame(() => typedRef.current?.focus());
            }}
          >
            打字
          </button>
        </div>
      )}

      <Sheet open={more} onClose={() => setMore(false)} label="更多" testId="more-panel">
        <div className="grid gap-4 sm:grid-cols-2">
          <Pick label="什麼時候提示" value={status.auto ? "auto" : "manual"} options={[["auto", "聽到就提示"], ["manual", "我按才提示"]]} onPick={(v) => send({ type: "auto", auto: v === "auto" })} />
          <Pick label="顯示多少" value={displayMode} options={[["points", "重點"], ["full", "完整答案"]]} onPick={(v) => void setMode(v as DisplayMode)} />
        </div>
        {job.language === "en" && (
          <label className="mt-3 flex min-h-11 items-center gap-3 font-bold">
            <input type="checkbox" checked={zhAssist} onChange={(e) => void setZh(e.target.checked)} />
            顯示中文翻譯
          </label>
        )}
        <div className="mt-4 grid sm:grid-cols-2 sm:gap-x-6">
          {(
            [
              ["finalized", `看定稿答案（${finalized.length}）`],
              ["code", "程式題"],
              ["phone", "接上手機"],
              ["transcript", "看逐字稿"],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} className="line" onClick={() => show(k)}>{label}</button>
          ))}
        </div>
        <p className="mt-3 text-muted">{remaining >= 0 ? `還可以用 ${Math.floor(remaining / 60)} 分鐘。` : "時間用完了，這場不會中斷。"}</p>
        <ConfirmButton
          className="btn btn-danger mt-3 w-full"
          title="結束面試？"
          detail="會停止收音，並產生這場的報告。"
          yes="結束，看報告"
          disabled={phase === "ending"}
          testId="end-live"
          onConfirm={end}
        >
          結束面試
        </ConfirmButton>
      </Sheet>
      {phase === "ending" && (
        <div className="night absolute inset-0 z-10 grid place-content-center p-6" role="status">
          <p className="title">正在整理報告…</p>
        </div>
      )}
    </Shell>
  );
}

function Pick({ label, value, options, onPick }: { label: string; value: string; options: [string, string][]; onPick: (v: string) => void }) {
  return (
    <div>
      <p className="label">{label}</p>
      <div className="flex gap-2" role="radiogroup" onKeyDown={arrows} aria-label={label}>
        {options.map(([k, text]) => (
          <button key={k} type="button" role="radio" aria-checked={value === k} data-testid={`pick-${k}`} className="choice flex-1 !px-2" onClick={() => onPick(k)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 依面試的地方，只講要做的那一步 */
function PlaceGuide({ place, desktop, onShare }: { place: Place; desktop: boolean; onShare: () => void }) {
  if (place === "phone") return <p className="mt-3">開擴音，再從下面選一支離喇叭最近的麥克風。</p>;
  if (desktop)
    return (
      <div className="mt-3">
        <button className="btn btn-hi" type="button" onClick={onShare}>收電腦播放的聲音</button>
        <p className="mt-2 text-dim">第一次要在系統設定允許「螢幕與系統錄音」。</p>
      </div>
    );
  if (place === "app" && isMac())
    return (
      <p className="mt-3">
        Mac 的瀏覽器收不到會議軟體的聲音。改用瀏覽器開會議，或安裝 <Link href="/download" className="underline underline-offset-4">Mac 版</Link>。
      </p>
    );
  return (
    <div className="mt-3">
      <button className="btn btn-hi" type="button" onClick={onShare}>{place === "browser" ? "選擇面試的分頁" : "分享整個螢幕"}</button>
      <p className="mt-2 text-dim">{place === "browser" ? "記得打開「同時分享分頁音訊」。" : "記得打開「同時分享系統音訊」。"}</p>
    </div>
  );
}

function isMac() {
  return typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
}

function mergeSegs(prev: Segment[], add: Segment[]): Segment[] {
  if (!add.length) return prev;
  const seen = new Set(prev.map((s) => s.seq));
  const out = prev.slice();
  for (const s of add) if (!seen.has(s.seq)) out.push(s);
  return out.sort((a, b) => a.seq - b.seq);
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const noopSub = () => () => {};

function Shell({ job, live, children }: { job: Job; live?: boolean; children: React.ReactNode }) {
  // 畫面完成載入（可以操作）後才標記 ready
  const hydrated = useSyncExternalStore(noopSub, () => true, () => false);
  return (
    <div className="night fixed inset-0 z-40 flex flex-col overflow-hidden" data-testid="live-shell" data-fullscreen data-ready={hydrated ? "1" : "0"}>
      {live && <h1 className="sr-only">{`${job.company} ${job.title}面試`}</h1>}
      {!live && (
        <header className="gutter flex items-center gap-4 py-2">
          <Link href={`/app/jobs/${job.id}`} className="link">離開</Link>
          <span className="line-clamp-1 min-w-0 flex-1 text-right text-dim">
            {job.company}　{job.title}
          </span>
        </header>
      )}
      <div className={`relative flex min-h-0 flex-1 flex-col ${live ? "" : "overflow-y-auto"}`}>{children}</div>
    </div>
  );
}

function ChannelBox({ title, level, ok, err, fix, children, testId }: { title: string; level: number; ok: boolean | null; err: string | null; fix: string; children: React.ReactNode; testId: string }) {
  return (
    <section className="flex flex-col" data-testid={testId} data-ok={ok == null ? "unused" : ok ? "yes" : "no"}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="display text-2xl">{title}</h2>
        <span className={`font-bold ${ok ? "text-good" : "text-dim"}`} role="status" data-testid={`${testId}-state`}>
          {ok == null ? "沒有使用" : ok ? "聽得到" : "還沒聽到"}
        </span>
      </div>
      <div className="meter mb-4 mt-3" aria-hidden>
        <span style={{ transform: `scaleX(${levelPct(level) / 100})` }} />
      </div>
      {children}
      {err && <p className="mt-3 text-bad" role="alert">{err}</p>}
      {ok === false && !err && <p className="mt-3">{fix}</p>}
    </section>
  );
}

function Banner({ bad, children, testId }: { bad?: boolean; children: React.ReactNode; testId: string }) {
  return (
    <div className={`note ${bad ? "note-bad" : ""}`} role="status" data-testid={testId}>
      {children}
    </div>
  );
}

function Transcript({ segments, partial, shown }: { segments: Segment[]; partial: { other: string; self: string }; shown: boolean }) {
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (shown) end.current?.scrollIntoView({ block: "end" });
  }, [segments, partial, shown]);
  return (
    <ol className="mt-4 max-w-3xl space-y-3 text-lg" data-testid="transcript">
      {segments.length === 0 && <li className="text-dim">還沒有內容。</li>}
      {segments.map((s) => (
        <li key={s.seq} data-speaker={s.speaker} data-seq={s.seq} className={`flex gap-4 ${s.speaker === "other" ? "" : "text-dim"}`}>
          <b className="w-10 shrink-0">{s.speaker === "other" ? "對方" : "你"}</b>
          <span className="min-w-0">{s.text}</span>
        </li>
      ))}
      {(["other", "self"] as const).map((sp) =>
        partial[sp] ? (
          <li key={`p-${sp}`} className="flex gap-4 text-dim">
            <b className="w-10 shrink-0">{sp === "other" ? "對方" : "你"}</b>
            <span className="min-w-0">{partial[sp]}</span>
          </li>
        ) : null,
      )}
      <li ref={end} aria-hidden />
    </ol>
  );
}
