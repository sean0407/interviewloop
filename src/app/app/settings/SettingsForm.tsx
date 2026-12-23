"use client";
import { arrows } from "@/components/arrows";
import { attempt } from "@/components/attempt";
import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import { CueView } from "@/components/CueView";
import { updateSettings } from "./actions";

type S = { display_mode: "points" | "full"; zh_assist: boolean; save_own_audio: boolean };
/** 選項改了，右邊的畫面跟著變：看得到差別就不用說明 */
const SAMPLE = {
  question: "Why are you interested in this role?",
  line: "It matches what I did in my last job.",
  points: ["Built the ordering system", "Cut load time by half"],
  zh: "你為什麼對這個職位有興趣？",
  full: "It matches what I did in my last job. I built the ordering system and cut its load time by half, and I want to do that at a larger scale.",
};
const noopSub = () => () => {};

export function SettingsForm({ initial }: { initial: S }) {
  const hydrated = useSyncExternalStore(noopSub, () => true, () => false);
  const [s, setS] = useState<S>(initial);
  const saved = useRef(initial); // 伺服器確定存好的值
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function save(patch: Partial<S>) {
    setS((cur) => ({ ...cur, ...patch }));
    setMsg(null);
    start(async () => {
      const r = await attempt(() => updateSettings(patch), "連線中斷，請再試一次。");
      // 沒存成功就把畫面改回來：看起來關了錄音、實際還開著最糟
      if (!r.error) saved.current = { ...saved.current, ...patch };
      else setS((cur) => ({ ...cur, ...Object.fromEntries(Object.keys(patch).map((k) => [k, saved.current[k as keyof S]])) }));
      setMsg(r.error ? { ok: false, text: `沒有存到：${r.error}` } : { ok: true, text: "已儲存" });
    });
  }

  return (
    <form className="mt-10 grid gap-x-12 gap-y-8 lg:grid-cols-2" data-testid="settings-form" data-ready={hydrated ? "1" : "0"} onSubmit={(e) => e.preventDefault()}>
      <div className="space-y-7">
        <h2 className="display text-2xl">面試時的提示</h2>
        <div>
          <span className="label">顯示多少</span>
          <div className="flex gap-2" role="radiogroup" onKeyDown={arrows} aria-label="顯示多少">
            {(
              [
                ["points", "重點"],
                ["full", "完整答案"],
              ] as const
            ).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={s.display_mode === v} className="choice" onClick={() => save({ display_mode: v })}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="flex min-h-11 items-center gap-3 font-bold">
          <input type="checkbox" checked={s.zh_assist} onChange={(e) => save({ zh_assist: e.target.checked })} data-testid="zh-assist" />
          英文面試附上問題的中文翻譯
        </label>
        <div>
          <label className="flex min-h-11 items-center gap-3 font-bold">
            <input type="checkbox" checked={s.save_own_audio} onChange={(e) => save({ save_own_audio: e.target.checked })} data-testid="save-own-audio" aria-describedby="rec-note" />
            保存我自己的錄音
          </label>
          <p id="rec-note" className="mt-1 text-muted">
            面試官的聲音不會另外錄下。請戴耳機：用喇叭時，麥克風仍可能收到面試官的聲音。30 天後自動刪除。
          </p>
          <details className="mt-1">
            <summary className="link">什麼時候不會錄</summary>
            <p className="mt-1">面試官的聲音是從麥克風收進來時（電話開擴音、在同一個房間），那一場不會保存錄音。</p>
          </details>
        </div>
        <p className={`min-h-7 font-bold ${msg && !msg.ok ? "text-bad" : "text-good"}`} role="status" data-testid="settings-status">
          {pending ? "儲存中…" : msg?.text}
        </p>
      </div>
      <div className="night self-start p-6 sm:p-8" aria-hidden data-testid="settings-preview">
        <p className="mb-4 text-sm text-dim">範例</p>
        <CueView question={SAMPLE.question} firstLine={SAMPLE.line} points={SAMPLE.points} highlight small />
        {s.zh_assist && <p className="mt-4">{SAMPLE.zh}</p>}
        {s.display_mode === "full" && <p className="mt-4 leading-7">{SAMPLE.full}</p>}
      </div>
    </form>
  );
}
