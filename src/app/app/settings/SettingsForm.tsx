"use client";
import { useState, useSyncExternalStore, useTransition } from "react";
import { updateSettings } from "./actions";

type S = { display_mode: "points" | "full"; zh_assist: boolean; save_own_audio: boolean };
const noopSub = () => () => {};

export function SettingsForm({ initial }: { initial: S }) {
  const hydrated = useSyncExternalStore(noopSub, () => true, () => false);
  const [s, setS] = useState<S>(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save(patch: Partial<S>) {
    setS((cur) => ({ ...cur, ...patch }));
    setMsg(null);
    start(async () => {
      const r = await updateSettings(patch);
      setMsg(r.error ? `儲存失敗：${r.error}` : "已儲存");
    });
  }

  return (
    <form className="panel mt-6 space-y-6 p-5" data-testid="settings-form" data-ready={hydrated ? "1" : "0"} onSubmit={(e) => e.preventDefault()}>
      <fieldset>
        <legend className="serif text-lg font-bold">提示卡顯示方式</legend>
        <p className="mt-1 text-sm text-muted">正式面試與模擬面試的協助視窗都會套用。</p>
        <div className="mt-3 flex gap-3" role="radiogroup" aria-label="提示卡顯示方式">
          {(
            [
              ["points", "重點"],
              ["full", "完整答案"],
            ] as const
          ).map(([v, label]) => (
            <label key={v} className={`btn !min-h-9 ${s.display_mode === v ? "btn-primary" : "btn-ghost"}`}>
              <input type="radio" name="display_mode" className="sr-only" checked={s.display_mode === v} onChange={() => save({ display_mode: v })} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={s.zh_assist} onChange={(e) => save({ zh_assist: e.target.checked })} data-testid="zh-assist" />
        <span>
          <span className="font-semibold">英文面試顯示中文輔助</span>
          <span className="block text-sm text-muted">英文提示下方附中文翻譯與術語對照。</span>
        </span>
      </label>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={s.save_own_audio} onChange={(e) => save({ save_own_audio: e.target.checked })} data-testid="save-own-audio" />
        <span>
          <span className="font-semibold">保存我自己的錄音</span>
          <span className="block text-sm text-muted">
            預設關閉。開啟後只錄你自己的麥克風，可在檢討報告回放；只在對方的聲音是從分頁、螢幕分享或系統聲音擷取的場次才錄（對方來自麥克風類裝置或同處一室時不錄）；場次結束滿 30 天自動刪除，逐字稿與報告保留。對方的聲音不會另外被錄下或保存；但如果你用喇叭而不是耳機，麥克風仍可能收到一些喇叭裡的聲音（瀏覽器的回音消除無法完全去掉），建議戴耳機。
          </span>
        </span>
      </label>
      <p className="h-5 text-sm text-pine" role="status" data-testid="settings-status">
        {pending ? "儲存中…" : msg}
      </p>
    </form>
  );
}
