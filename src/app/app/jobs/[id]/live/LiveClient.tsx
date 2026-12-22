"use client";
// 正式面試即時協助（網頁版）。流程：使用規範 → 設備測試（兩條聲音）→ 待命與提示 → 結束產生報告。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { T } from "@/copy/zh";
import { BRAND } from "@/config/brand";
import { createClient } from "@/lib/supabase/client";
import { RealtimeClient, type ConnState } from "@/lib/realtime-client";
import { OwnRecorder, finishOwnRecording } from "@/lib/own-recorder";
import { ChannelCapture, CaptureError, HEARD_RMS, levelPct, listInputs, primeMicPermission, type CaptureSource } from "@/lib/audio-capture";
import { FinalizedList, PromptCard, type DisplayMode } from "@/components/PromptCard";
import type { Card, Segment } from "@/core/live/engine";
import type { CodeLanguage } from "@/core/ai/schemas";
import { acceptLiveRules, updateSettings } from "@/app/app/settings/actions";
import { useDesktop } from "@/lib/desktop";
import { CodePanel } from "./CodePanel";
import { PhonePanel } from "./PhonePanel";

type Job = { id: string; company: string; title: string; language: "zh" | "en" };
type Status = { stt: "ok" | "down"; ai: "ok" | "down"; paused: boolean; auto: boolean };
type Phase = "rules" | "setup" | "starting" | "live" | "ending";
type Tab = "cue" | "finalized" | "code" | "phone";

export const HOTKEY_LABEL = "⌥ Q";

export function LiveClient({
  job,
  finalizedCount,
  remainingSeconds,
  initialSettings,
  rulesAccepted,
}: {
  job: Job;
  finalizedCount: number;
  remainingSeconds: number;
  initialSettings: { displayMode: DisplayMode; zhAssist: boolean; saveOwnAudio: boolean };
  rulesAccepted: boolean;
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
  const [showSettings, setShowSettings] = useState(false);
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

  useEffect(() => {
    capOther.current = new ChannelCapture(0, null, (r) => onLevel("other", r), () => setCapErr((e) => ({ ...e, other: "分享已停止。請重新選擇對方聲音來源。" })));
    capSelf.current = new ChannelCapture(1, null, (r) => onLevel("self", r));
    const iv = setInterval(() => {
      const now = Date.now();
      setHeard({ other: now - heardAt.current.other < 2500, self: now - heardAt.current.self < 2500 });
    }, 300);
    return () => {
      clearInterval(iv);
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
      setError(e instanceof CaptureError ? e.message : "瀏覽器沒有麥克風權限。請在網址列左側的權限設定允許麥克風，然後重新整理。");
    }
  }

  async function chooseOther(src: CaptureSource) {
    setOtherSrc(src);
    setCapErr((e) => ({ ...e, other: null }));
    heardAt.current.other = 0;
    try {
      await capOther.current!.start(src);
    } catch (e) {
      setCapErr((x) => ({ ...x, other: (e as Error).message }));
      setOtherSrc({ kind: "none" });
    }
  }
  async function chooseSelf(src: CaptureSource) {
    setSelfSrc(src);
    setCapErr((e) => ({ ...e, self: null }));
    heardAt.current.self = 0;
    try {
      await capSelf.current!.start(src);
    } catch (e) {
      setCapErr((x) => ({ ...x, self: (e as Error).message }));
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

  async function start() {
    setError(null);
    setPhase("starting");
    const res = await fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobId: job.id, kind: "live", language: job.language }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setPhase("setup");
      setError(body.error ?? "無法開始");
      if (res.status === 402) router.push(`/pricing?reason=${encodeURIComponent(body.reason ?? "")}`);
      return;
    }
    const sid = body.sessionId as string;
    setSessionId(sid);
    startedAt.current = Date.now();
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
    if (ownAudioAllowed && capSelf.current?.stream) {
      const rec = new OwnRecorder();
      if (rec.start(capSelf.current.stream)) recorder.current = rec;
    }
    setPhase("live");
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

  const send = (m: Record<string, unknown>) => {
    if (!rt.current?.send(m)) setNotice("連線中斷中，這個動作稍後再試。");
  };

  const manual = useCallback(() => {
    if (!rt.current?.send({ type: "manual_trigger" })) setNotice("連線中斷中，請稍候或改用打字輸入。");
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
    if (!confirm("結束這場即時協助並產生檢討報告？")) return;
    setPhase("ending");
    const rec = recorder.current;
    recorder.current = null;
    await finishOwnRecording(rec, sessionId);
    stopCapture();
    if (!rt.current?.send({ type: "end" })) {
      // 即時連線不通時走備援路徑
      await fetch(`/api/sessions/${sessionId}/end`, { method: "POST" });
      rt.current?.close();
      router.push(`/app/sessions/${sessionId}?from=live`);
    }
  }

  async function setMode(m: DisplayMode) {
    setDisplayMode(m);
    await updateSettings({ display_mode: m });
  }
  async function setZh(v: boolean) {
    setZhAssist(v);
    await updateSettings({ zh_assist: v });
  }

  const current = useMemo(() => cards.find((c) => c.id === currentId) ?? cards[cards.length - 1] ?? null, [cards, currentId]);
  const codeCard = useMemo(() => [...cards].reverse().find((c) => c.source === "code") ?? null, [cards]);

  // ---------- 畫面 ----------
  if (phase === "rules")
    return (
      <Shell job={job}>
        <div className="mx-auto max-w-2xl px-6 py-16">
          <p className="folio !text-[#8b95a5]">Before you start</p>
          <h1 className="serif mt-2 text-3xl font-bold text-[#fffaf0]">{T.liveRules.title}</h1>
          <ol className="mt-8 space-y-4 text-lg leading-8 text-[#e9e4d8]" data-testid="live-rules">
            {T.liveRules.items.map((t, i) => (
              <li key={i} className="flex gap-4">
                <span className="serif text-2xl font-bold text-src-draft">{i + 1}</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
          <div className="mt-10 flex flex-wrap gap-3">
            <button
              className="btn btn-brass"
              onClick={async () => {
                const r = await acceptLiveRules();
                if (r.error) setError(r.error);
                else setPhase("setup");
              }}
            >
              {T.liveRules.accept}
            </button>
            <Link href={`/app/jobs/${job.id}`} className="btn btn-ghost">返回</Link>
          </div>
          {error && <p className="mt-4 text-rust" role="alert">{error}</p>}
          <p className="mt-8 text-sm text-[#8b95a5]">
            完整內容見 <Link href="/terms" className="underline">服務條款</Link>。
          </p>
        </div>
      </Shell>
    );

  if (phase === "setup" || phase === "starting")
    return (
      <Shell job={job}>
        <div className="mx-auto max-w-4xl px-6 py-10">
          <p className="folio !text-[#8b95a5]">Device check</p>
          <h1 className="serif mt-2 text-3xl font-bold text-[#fffaf0]">設備測試</h1>
          <p className="mt-2 text-[#a9b1bd]">
            確認「聽得到對方」與「聽得到你」兩條聲音。設備測試不計入用量。這個職缺有 <b className="text-[#fffaf0]">{finalizedCount}</b> 題定稿答案，會優先用在提示裡。
          </p>
          {!permAsked ? (
            <div className="panel mt-8 p-6">
              <p className="text-[#e9e4d8]">先允許瀏覽器使用麥克風，才能列出你的音訊裝置。</p>
              <button className="btn btn-brass mt-4" onClick={askPermission} data-testid="grant-mic">允許麥克風並開始測試</button>
            </div>
          ) : (
            <div className="mt-8 grid gap-5 md:grid-cols-2">
              <ChannelBox
                testId="channel-other"
                title="聽得到對方"
                hint={
                  desktop
                    ? "Mac 版：選「電腦播放的聲音」即可擷取任何會議軟體的聲音（第一次需要在系統設定允許「螢幕與系統錄音」）。電話面試：選一個麥克風收喇叭的聲音。"
                    : "面試在瀏覽器分頁（Meet、Zoom 網頁版、Teams 網頁版）：選「分享分頁或螢幕的聲音」，分享面試的分頁並勾選「分享分頁音訊」。桌面版會議軟體在 Windows：分享整個螢幕並勾選系統音訊；在 Mac 請用 Mac 版程式。電話面試：選一個麥克風收喇叭的聲音。"
                }
                level={levels.other}
                ok={otherOk}
                err={capErr.other}
                fix="還沒聽到對方的聲音：請讓對方（或測試影片）說話；確認分享時有勾選音訊、會議軟體的音量沒有靜音。"
              >
                <select
                  className="field"
                  aria-label="對方聲音來源"
                  value={otherSrc.kind === "device" ? `device:${otherSrc.deviceId}` : otherSrc.kind}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "tab") void chooseOther({ kind: "tab" });
                    else if (v === "none") void chooseOther({ kind: "none" });
                    else void chooseOther({ kind: "device", deviceId: v.slice(7) });
                  }}
                >
                  <option value="none">不擷取（只用打字或快捷鍵）</option>
                  <option value="tab">{desktop ? "電腦播放的聲音（系統聲音）" : "分享分頁或螢幕的聲音"}</option>
                  {inputs.map((d) => (
                    <option key={d.deviceId} value={`device:${d.deviceId}`}>
                      音訊輸入：{d.label || "未命名裝置"}
                    </option>
                  ))}
                </select>
              </ChannelBox>
              <ChannelBox
                testId="channel-self"
                title="聽得到你"
                hint="選你說話用的麥克風。戴耳機最好，避免麥克風收到對方的聲音。"
                level={levels.self}
                ok={selfOk}
                err={capErr.self}
                fix="還沒聽到你的聲音：請對著麥克風說一句話；檢查系統的麥克風是否靜音或選錯裝置。"
              >
                <select
                  className="field"
                  aria-label="你的麥克風"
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
          {permAsked && otherSrc.kind === "none" && selfSrc.kind !== "none" && (
            <p className="mt-4 text-sm text-src-draft">沒有擷取對方的聲音：只能用打字或快捷鍵觸發提示。</p>
          )}
          {permAsked && selfSrc.kind === "none" && otherSrc.kind !== "none" && (
            <p className="mt-4 text-sm text-src-draft">沒有使用麥克風：系統無法分辨你說的話，報告裡不會有你的回答。</p>
          )}
          {permAsked && initialSettings.saveOwnAudio && selfSrc.kind !== "none" && otherSrc.kind !== "tab" && (
            <p className="mt-4 text-sm text-src-draft" data-testid="own-audio-skipped">
              你開啟了「保存我自己的錄音」，但對方的聲音不是從{desktop ? "系統聲音" : "分頁或螢幕分享"}擷取：麥克風可能同時錄到對方，所以這場不會保存錄音。
            </p>
          )}
          {error && (
            <p className="mt-4 text-rust" role="alert">
              {error}
            </p>
          )}
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <button className="btn btn-brass" disabled={!canStart || phase === "starting"} onClick={start} data-testid="start-live">
              {phase === "starting" ? "開始中…" : "兩條聲音都確認了，進入待命"}
            </button>
            <span className="text-sm text-[#8b95a5]">剩餘即時協助：{Math.floor(remainingSeconds / 60)} 分鐘。進行中的場次不會因額度用完被中斷，單場上限 90 分鐘。</span>
          </div>
        </div>
      </Shell>
    );

  const remaining = remainingSeconds - elapsed;
  return (
    <Shell job={job} live>
      {/* 狀態列 */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-night-3 px-5 py-3 text-sm" data-testid="status-bar">
        <ConnBadge conn={conn} />
        <Badge ok={status.stt === "ok"} testId="stt-status" okText="語音辨識正常" badText="語音辨識中斷" />
        <Badge ok={status.ai === "ok"} testId="ai-status" okText="提示服務正常" badText="提示服務中斷" />
        <span className="font-mono text-[#a9b1bd]" data-testid="elapsed">{fmt(elapsed)}</span>
        <span className={`text-xs ${remaining < 0 ? "text-src-knowledge" : "text-[#8b95a5]"}`}>{remaining >= 0 ? `額度剩 ${Math.floor(remaining / 60)} 分` : "已超出額度，本場繼續、超出部分記為欠額"}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button className={`btn !min-h-8 !px-3 text-xs ${muted ? "btn-brass" : "btn-ghost"}`} onClick={() => setMuted((v) => !v)} aria-pressed={muted} data-testid="mute">
            {muted ? "已暫停收音" : "暫停收音"}
          </button>
          <button className="btn btn-ghost !min-h-8 !px-3 text-xs" onClick={() => send({ type: "auto", auto: !status.auto })} aria-pressed={!status.auto} data-testid="auto-toggle">
            {status.auto ? "自動提示" : "手動提示"}
          </button>
          <button className={`btn !min-h-8 !px-3 text-xs ${status.paused ? "btn-brass" : "btn-ghost"}`} onClick={() => send({ type: "pause", paused: !status.paused })} aria-pressed={status.paused} data-testid="pause">
            {status.paused ? "已暫停提示" : "暫停提示"}
          </button>
          <div className={showSettings ? "contents sm:relative sm:block" : "sm:relative"}>
            <button className="btn btn-ghost !min-h-8 !px-3 text-xs" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} data-testid="open-settings">
              設定
            </button>
            {showSettings && (
              <div className="panel order-last w-full p-4 text-sm sm:absolute sm:right-0 sm:z-10 sm:mt-2 sm:w-72" data-testid="settings-panel">
                <p className="label !text-[#a9b1bd]">提示顯示方式</p>
                <div className="flex gap-2" role="radiogroup" aria-label="提示顯示方式">
                  {(["points", "full"] as const).map((m) => (
                    <button key={m} role="radio" aria-checked={displayMode === m} className={`btn !min-h-9 flex-1 text-sm ${displayMode === m ? "btn-brass" : "btn-ghost"}`} onClick={() => void setMode(m)}>
                      {m === "points" ? "重點" : "完整答案"}
                    </button>
                  ))}
                </div>
                <label className="mt-4 flex items-center gap-2">
                  <input type="checkbox" checked={zhAssist} onChange={(e) => void setZh(e.target.checked)} />
                  英文面試顯示中文翻譯與關鍵詞註解
                </label>
              </div>
            )}
          </div>
          <button className="btn btn-danger !min-h-8 !px-3 text-xs" onClick={end} disabled={phase === "ending"} data-testid="end-live">
            {phase === "ending" ? "產生報告中…" : "結束並產生報告"}
          </button>
        </div>
      </div>

      {/* 降級與連線提示 */}
      <div className="space-y-2 px-5 pt-3">
        {conn.state === "reconnecting" && (
          <Banner tone="warn" testId="banner-reconnect">
            連線中斷，正在自動重新連線（第 {conn.attempt} 次）。重連後逐字稿會自動接續。
          </Banner>
        )}
        {status.stt === "down" && (
          <Banner tone="bad" testId="banner-stt">
            語音辨識暫時中斷。請直接在下方輸入面試官的問題，一樣會產生提示。
            <button className="ml-3 underline" onClick={() => typedRef.current?.focus()}>
              去輸入
            </button>
          </Banner>
        )}
        {status.ai === "down" && (
          <Banner tone="bad" testId="banner-ai">
            提示服務暫時無法使用。你可以直接瀏覽這個職缺的定稿答案。
            <button className="ml-3 underline" onClick={() => setTab("finalized")} data-testid="open-finalized">
              打開定稿答案
            </button>
          </Banner>
        )}
        {notice && (
          <Banner tone="info" testId="banner-notice">
            {notice}
            <button className="ml-3 underline" onClick={() => setNotice(null)}>
              知道了
            </button>
          </Banner>
        )}
      </div>

      {/* 手機：整頁一起捲動、輸入列貼在底部；電腦：左右兩欄各自捲動 */}
      <div className="flex flex-1 flex-col lg:grid lg:min-h-0 lg:grid-cols-[1fr_380px]">
        <section className="flex flex-col px-5 pb-4 lg:min-h-0">
          <nav className="mt-3 flex flex-wrap gap-x-1 border-b border-night-3 text-sm" role="tablist">
            {(
              [
                ["cue", "提示"],
                ["finalized", `定稿答案（${finalized.length}）`],
                ["code", "程式題"],
                ["phone", "手機第二螢幕"],
              ] as [Tab, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 sm:px-4 ${tab === k ? "border-src-draft text-[#fffaf0]" : "border-transparent text-[#8b95a5] hover:text-[#e9e4d8]"}`}>
                {label}
              </button>
            ))}
          </nav>
          <div className="py-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            {tab === "cue" &&
              (current ? (
                <>
                  <PromptCard key={current.id} card={current} mode={displayMode} zhAssist={zhAssist} onSolution={(id, l) => send({ type: "code_solution", cardId: id, language: l })} codeLanguage={codeLang} />
                  {cards.length > 1 && (
                    <div className="mt-10 border-t border-night-3 pt-4">
                      <p className="mb-2 text-xs tracking-wider text-[#6b7585]">本場先前的提示</p>
                      <ol className="space-y-1 text-sm" data-testid="card-history">
                        {[...cards].reverse().map((c) => (
                          <li key={c.id}>
                            <button className={`text-left hover:text-[#fffaf0] ${c.id === current.id ? "text-[#fffaf0]" : "text-[#8b95a5]"}`} onClick={() => setCurrentId(c.id)}>
                              <span className={`src-${c.source} mr-2`}>●</span>
                              {c.question}
                            </button>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </>
              ) : (
                <div className="py-16 text-center" data-testid="standby">
                  <span className="live-dot dot bg-src-finalized" />
                  <p className="serif mt-4 text-2xl text-[#e9e4d8]">待命中</p>
                  <p className="mt-2 text-[#8b95a5]">{detecting ? "偵測到問題，提示產生中…" : "面試官問完問題後，提示會出現在這裡。"}</p>
                </div>
              ))}
            {tab === "finalized" && (
              <div data-testid="finalized-tab">
                <input className="field" placeholder="搜尋定稿答案" value={finFilter} onChange={(e) => setFinFilter(e.target.value)} aria-label="搜尋定稿答案" />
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
                onClear={() => send({ type: "code_clear" })}
              />
            )}
            {tab === "phone" && sessionId && <PhonePanel sessionId={sessionId} />}
          </div>
          {/* 打字輸入與手動觸發 */}
          <form
            className="sticky bottom-0 -mx-5 flex flex-wrap gap-2 border-t border-night-3 bg-night px-5 py-3 lg:static lg:mx-0 lg:flex-nowrap lg:px-0 lg:pb-0 lg:pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              const t = typed.trim();
              if (!t) return;
              send({ type: "typed_question", text: t });
              setTyped("");
              setDetecting(true);
            }}
          >
            <input ref={typedRef} className="field min-w-0 flex-1 basis-40 text-base" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="偵測錯了或聽不清楚？直接輸入面試官的問題，按 Enter" aria-label="輸入問題" data-testid="typed-question" />
            <button className="btn btn-ghost shrink-0" type="submit">送出</button>
            <button type="button" className="btn btn-brass w-full shrink-0 lg:w-auto" onClick={manual} data-testid="manual-trigger" title={`快捷鍵 ${HOTKEY_LABEL}（Windows：Alt+Q）`}>
              提示這一題 <kbd className="ml-2 rounded border border-current px-1 font-mono text-xs">{HOTKEY_LABEL}</kbd>
            </button>
          </form>
        </section>

        <aside className="flex flex-col border-t border-night-3 lg:min-h-0 lg:border-l lg:border-t-0">
          <p className="border-b border-night-3 px-5 py-3 text-xs tracking-wider text-[#6b7585]">即時逐字稿・對方的聲音不會被保存</p>
          <Transcript segments={segments} partial={partial} />
        </aside>
      </div>
    </Shell>
  );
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
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-night-3 px-5 py-3">
        <Link href={`/app/jobs/${job.id}`} className="serif text-lg font-bold text-[#fffaf0]" onClick={(e) => live && !confirm("離開頁面會中斷提示（場次會在 5 分鐘內等你重新連線），確定？") && e.preventDefault()}>
          {BRAND.name}
        </Link>
        <span className="line-clamp-2 min-w-0 flex-1 basis-40 text-sm text-[#a9b1bd]">
          {job.company}・{job.title}・{T.language[job.language]}面試
        </span>
        <span className="text-xs text-[#6b7585] sm:ml-auto">一般視窗，不會對螢幕分享隱藏</span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
    </div>
  );
}

function ChannelBox({ title, hint, level, ok, err, fix, children, testId }: { title: string; hint: string; level: number; ok: boolean | null; err: string | null; fix: string; children: React.ReactNode; testId: string }) {
  return (
    <div className="panel p-5" data-testid={testId} data-ok={ok == null ? "unused" : ok ? "yes" : "no"}>
      <div className="flex items-center justify-between">
        <h2 className="serif text-xl font-bold text-[#fffaf0]">{title}</h2>
        <span className={`text-sm font-bold ${ok == null ? "text-[#8b95a5]" : ok ? "text-src-finalized" : "text-src-draft"}`} data-testid={`${testId}-state`}>
          {ok == null ? "未使用" : ok ? "通過：收得到聲音" : "還沒聽到聲音"}
        </span>
      </div>
      <div className="mt-4">{children}</div>
      <div className="meter mt-4" aria-hidden>
        <span style={{ width: `${levelPct(level)}%` }} />
      </div>
      {err && <p className="mt-3 text-sm text-rust" role="alert">{err}</p>}
      {ok === false && !err && <p className="mt-3 text-sm text-src-draft">{fix}</p>}
      <p className="mt-3 text-xs leading-5 text-[#8b95a5]">{hint}</p>
    </div>
  );
}

function ConnBadge({ conn }: { conn: { state: ConnState; attempt: number } }) {
  const map: Record<ConnState, [string, string]> = {
    connecting: ["連線中", "bg-src-draft"],
    open: ["已連線", "bg-src-finalized live-dot"],
    reconnecting: ["重新連線中", "bg-src-knowledge"],
    ended: ["已結束", "bg-[#6b7585]"],
  };
  const [label, cls] = map[conn.state];
  return (
    <span className="flex items-center gap-2" data-testid="conn-status" data-state={conn.state}>
      <span className={`dot ${cls}`} />
      {label}
    </span>
  );
}

function Badge({ ok, okText, badText, testId }: { ok: boolean; okText: string; badText: string; testId: string }) {
  return (
    <span className={`flex items-center gap-2 ${ok ? "text-[#a9b1bd]" : "font-bold text-src-knowledge"}`} data-testid={testId} data-ok={ok ? "yes" : "no"}>
      <span className={`dot ${ok ? "bg-src-finalized" : "bg-src-knowledge"}`} />
      {ok ? okText : badText}
    </span>
  );
}

function Banner({ tone, children, testId }: { tone: "warn" | "bad" | "info"; children: React.ReactNode; testId: string }) {
  const cls = tone === "bad" ? "border-src-knowledge/60 bg-src-knowledge/10 text-[#f6d5cb]" : tone === "warn" ? "border-src-draft/60 bg-src-draft/10 text-[#f1e1b8]" : "border-night-3 bg-night-2 text-[#e9e4d8]";
  return (
    <div className={`rounded border px-4 py-2 text-sm ${cls}`} role="status" data-testid={testId}>
      {children}
    </div>
  );
}

function Transcript({ segments, partial }: { segments: Segment[]; partial: { other: string; self: string } }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [segments, partial]);
  return (
    <ol ref={ref} className="max-h-72 space-y-3 overflow-y-auto px-5 py-4 text-sm leading-6 lg:max-h-none lg:min-h-0 lg:flex-1" data-testid="transcript">
      {segments.map((s) => (
        <li key={s.seq} data-speaker={s.speaker} data-seq={s.seq} className="flex gap-3">
          <span className={`w-8 shrink-0 text-xs font-bold ${s.speaker === "other" ? "text-src-generated" : "text-[#8b95a5]"}`}>{s.speaker === "other" ? "對方" : "我"}</span>
          <span className={s.speaker === "other" ? "text-[#fffaf0]" : "text-[#a9b1bd]"}>{s.text}</span>
        </li>
      ))}
      {(["other", "self"] as const).map((sp) =>
        partial[sp] ? (
          <li key={`p-${sp}`} className="flex gap-3 opacity-60">
            <span className="w-8 shrink-0 text-xs">{sp === "other" ? "對方" : "我"}</span>
            <span>{partial[sp]}</span>
          </li>
        ) : null,
      )}
      {segments.length === 0 && <li className="text-[#6b7585]">還沒有逐字稿。</li>}
    </ol>
  );
}
