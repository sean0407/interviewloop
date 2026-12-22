"use client";
// 程式面試：貼上題目文字，或上傳／貼上一張你自己截的題目圖片。每次都由你主動送出，不會自動擷取畫面。
import { useState } from "react";
import { PromptCard, type DisplayMode } from "@/components/PromptCard";
import type { Card } from "@/core/live/engine";
import type { CodeLanguage } from "@/core/ai/schemas";

const LANGS: { id: CodeLanguage; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "javascript", label: "JavaScript" },
  { id: "java", label: "Java" },
  { id: "cpp", label: "C++" },
  { id: "sql", label: "SQL" },
];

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
    <div className="space-y-6" data-testid="code-panel">
      <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
        <div
          onPaste={(e) => {
            const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
            if (f) {
              e.preventDefault();
              void sendImage(f);
            }
          }}
        >
          <label className="label !text-[#a9b1bd]" htmlFor="code-problem">題目文字</label>
          <textarea id="code-problem" className="field font-mono text-sm" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="把題目貼在這裡；也可以直接在這裡貼上截圖" data-testid="code-problem" />
        </div>
        <div className="space-y-3">
          <div>
            <label className="label !text-[#a9b1bd]" htmlFor="code-lang">程式語言</label>
            <select id="code-lang" className="field" value={language} onChange={(e) => onLanguage(e.target.value as CodeLanguage)}>
              {LANGS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <button
            className="btn btn-brass w-full"
            disabled={text.trim().length < 5}
            onClick={() => {
              setErr(null);
              onSubmit({ text: text.trim() });
            }}
            data-testid="code-submit"
          >
            產生解題提示
          </button>
          <label className="btn btn-ghost w-full cursor-pointer">
            {busy ? "讀取截圖中…" : "上傳題目截圖"}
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
          {card && (
            <button className="w-full text-sm text-[#8b95a5] underline-offset-4 hover:underline" onClick={onClear}>
              換下一題（清除目前題目）
            </button>
          )}
        </div>
      </div>
      <p className="text-xs text-[#6b7585]">截圖由你自己用系統截圖（Mac：⌘⇧4；Windows：Win+Shift+S）後貼上或上傳。本服務不會自動或連續擷取你的畫面，也不支援線上筆試或監考測驗代答。</p>
      {err && <p className="text-rust" role="alert">{err}</p>}
      {problemRead && (
        <div className="rounded border border-night-3 p-3 text-sm" data-testid="problem-read">
          <p className="text-xs tracking-wider text-[#8b95a5]">從截圖讀到的題目{problemRead.confidence === "low" ? "（辨識把握低，請核對）" : ""}</p>
          <p className="mt-1 whitespace-pre-wrap text-[#e9e4d8]">{problemRead.text}</p>
        </div>
      )}
      {card ? <PromptCard key={card.id} card={card} mode={displayMode} onSolution={onSolution} codeLanguage={language} /> : <p className="text-[#8b95a5]">送出題目後，提示會依序出現：這題在考什麼、解法步驟、效率、邊界情況、思路講法。</p>}
    </div>
  );
}
