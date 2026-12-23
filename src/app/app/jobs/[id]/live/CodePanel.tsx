"use client";
// 程式面試：貼上題目文字，或上傳／貼上一張你自己截的題目圖片。每次都由你主動送出，不會自動擷取畫面。
import { useState } from "react";
import { CODE_LANGS, PromptCard, type DisplayMode } from "@/components/PromptCard";
import type { Card } from "@/core/live/engine";
import type { CodeLanguage } from "@/core/ai/schemas";

const MAX_IMAGE = 8 * 1024 * 1024;

export function CodePanel({
  language,
  onLanguage,
  problemRead,
  card,
  displayMode,
  onSubmit,
  onSolution,
  onClear,
}: {
  language: CodeLanguage;
  onLanguage: (l: CodeLanguage) => void;
  problemRead: { text: string; confidence: string } | null;
  card: Card | null;
  displayMode: DisplayMode;
  onSubmit: (p: { text?: string; image?: string; mime?: string }) => void;
  onSolution: (cardId: string, lang: CodeLanguage) => void;
  onClear: () => void;
}) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendImage(file: File) {
    setErr(null);
    if (!file.type.startsWith("image/")) return setErr("請選擇圖片檔（PNG、JPG）");
    if (file.size > MAX_IMAGE) return setErr("圖片太大（上限 8 MB）");
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    setBusy(true);
    onSubmit({ image: btoa(bin), mime: file.type });
    setTimeout(() => setBusy(false), 1500);
  }

  return (
    <div data-testid="code-panel">
      <h2 className="title">程式題</h2>
      {card ? (
        <button className="link mt-2" onClick={() => { setText(""); onClear(); }}>換下一題</button>
      ) : null}
      <div
        className={`mt-4 max-w-3xl ${card ? "hidden" : ""}`}
        onPaste={(e) => {
          const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
          if (f) {
            e.preventDefault();
            void sendImage(f);
          }
        }}
      >
        <label className="label" htmlFor="code-problem">題目</label>
        <textarea id="code-problem" className="field" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="貼上題目文字，或直接貼上截圖" data-testid="code-problem" />
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="w-40">
            <label className="label" htmlFor="code-lang">程式語言</label>
            <select id="code-lang" className="field" value={language} onChange={(e) => onLanguage(e.target.value as CodeLanguage)}>
              {CODE_LANGS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <button
            className="btn btn-hi"
            disabled={text.trim().length < 5}
            onClick={() => {
              setErr(null);
              onSubmit({ text: text.trim() });
            }}
            data-testid="code-submit"
          >
            看解題提示
          </button>
          <label className="btn btn-line cursor-pointer has-[:focus-visible]:outline-3">
            {busy ? "讀取中…" : "選擇截圖"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              aria-label="上傳題目截圖"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void sendImage(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        <p className="mt-3 text-dim">只會讀你自己貼上的截圖。不能用在線上筆試或監考測驗。</p>
      </div>
      {err && <p className="mt-3 text-bad" role="alert">{err}</p>}
      {problemRead && (
        <details className="group rule mt-5 max-w-3xl" data-testid="problem-read" open={problemRead.confidence === "low"}>
          <summary className="flex min-h-14 items-center font-bold">從截圖讀到的題目{problemRead.confidence === "low" ? "（看不太清楚，請核對）" : ""}<span aria-hidden className="display ml-auto pl-4 text-2xl transition-transform group-open:rotate-45">＋</span></summary>
          <p className="whitespace-pre-wrap pb-4">{problemRead.text}</p>
        </details>
      )}
      {card && (
        <div className="mt-4">
          <PromptCard key={card.id} card={card} mode={displayMode} onSolution={onSolution} codeLanguage={language} />
        </div>
      )}
    </div>
  );
}
