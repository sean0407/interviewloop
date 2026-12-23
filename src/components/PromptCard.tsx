"use client";
// 提示卡：正式面試、手機、模擬面試共用。先看到一行大字，再看到重點；其他資訊都放在後面。
// 螢光黃只標在「你自己定稿的答案」，現場產生的內容不標，一眼就能分辨能不能放心講。
import { arrows } from "@/components/arrows";
import { useState } from "react";
import { T } from "@/copy/zh";
import { cueSize } from "@/core/cue";
import { CueLine } from "./CueView";
import type { Card } from "@/core/live/engine";
import type { CodeLanguage } from "@/core/ai/schemas";

export type DisplayMode = "points" | "full";

export const CODE_LANGS: { id: CodeLanguage; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "javascript", label: "JavaScript" },
  { id: "java", label: "Java" },
  { id: "cpp", label: "C++" },
  { id: "sql", label: "SQL" },
];

function Source({ source }: { source: string }) {
  const text = T.source[source] ?? source;
  return (
    <span className="font-bold" data-testid="card-source" data-source={source}>
      {source === "finalized" ? <mark>{text}</mark> : text}
    </span>
  );
}

export function PromptCard({
  card,
  mode,
  zhAssist = true,
  compact = false,
  onSolution,
  codeLanguage,
}: {
  card: Card;
  mode: DisplayMode;
  zhAssist?: boolean;
  compact?: boolean;
  onSolution?: (cardId: string, lang: CodeLanguage) => void;
  codeLanguage?: CodeLanguage;
}) {
  const c = card.content;
  const [showFull, setShowFull] = useState(false);
  const fullVisible = mode === "full" || showFull;
  const partial = card.status === "partial";

  if (card.source === "code" && c.code) return <CodeCard card={card} onSolution={onSolution} codeLanguage={codeLanguage} compact={compact} />;

  return (
    <article className={`arrive ${compact ? "cue-small" : ""}`} data-testid="prompt-card" data-card-id={card.id} data-source={card.source} data-status={card.status} data-mode={mode}>
      <p className={`line-clamp-3 text-dim ${compact ? "" : "sm:text-lg"}`} data-testid="card-question">
        {card.question}
      </p>
      <p className="cue mt-2" data-len={cueSize(c.firstLine)} data-testid="card-first" aria-live="polite">
        {c.firstLine ? <CueLine text={c.firstLine} highlight={card.source === "finalized"} /> : partial ? "…" : ""}
      </p>
      {/* 中譯最後才到，放在第一行下面，不會把正在唸的句子往下推 */}
      {zhAssist && c.translation && (
        <p className="mt-3 text-lg" data-testid="card-translation">
          {c.translation}
        </p>
      )}
      {card.source === "knowledge" && <p className="mt-3"><Source source={card.source} /></p>}
      {c.points && c.points.length > 0 && (
        <ul className="cue-points mt-5" data-testid="card-points">
          {c.points.map((p, i) => (
            <li key={i}>
              {p}
              {zhAssist && c.glossary?.length ? <Gloss text={p} glossary={c.glossary} /> : null}
            </li>
          ))}
        </ul>
      )}
      {partial && c.firstLine && (
        <p className="mt-4 text-dim" data-testid="card-streaming">
          重點還在整理，可以先開口
        </p>
      )}
      {c.experience && (
        <p className="mt-5 text-lg" data-testid="card-experience">
          <b>可以講的經歷：</b>
          {c.experience}
        </p>
      )}
      {c.stallLine && (
        <p className="mt-3 text-lg" data-testid="card-stall">
          <b>不確定時可以說：</b>
          {c.stallLine}
        </p>
      )}
      {c.missingFacts && c.missingFacts.length > 0 && (
        <p className="note mt-4" data-testid="card-missing">
          <b>履歷裡沒有，要你自己補：</b>
          {c.missingFacts.join("；")}
        </p>
      )}
      <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-dim">
        {card.source !== "knowledge" && <Source source={card.source} />}
        {c.confidence && c.confidence !== "high" && <span data-testid="card-confidence">{T.confidence[c.confidence]}</span>}
        {card.trigger === "manual" && <span>手動觸發</span>}
        {card.trigger === "typed" && <span>打字輸入</span>}
      </p>
      {c.full && (
        <div className="mt-1">
          {mode === "points" && (
            <button className="link" onClick={() => setShowFull((v) => !v)} aria-expanded={showFull}>
              {showFull ? "收起完整答案" : "看完整答案"}
            </button>
          )}
          {fullVisible && (
            <p className="mt-2 max-w-[42em] whitespace-pre-wrap text-lg leading-8" data-testid="card-full">
              {c.full}
            </p>
          )}
        </div>
      )}
      {card.source === "unavailable" && c.finalizedList && (
        <div className="mt-4" data-testid="card-unavailable">
          <FinalizedList items={c.finalizedList ?? []} />
        </div>
      )}
    </article>
  );
}

function Gloss({ text, glossary }: { text: string; glossary: { term: string; zh: string }[] }) {
  const hits = glossary.filter((g) => text.toLowerCase().includes(g.term.toLowerCase()));
  if (!hits.length) return null;
  return <span className="ml-2 text-base font-normal text-dim">（{hits.map((g) => `${g.term}＝${g.zh}`).join("、")}）</span>;
}

/** 定稿答案清單：點一題，直接用大字看那一題 */
export function FinalizedList({ items, filter = "" }: { items: { question: string; answer: string }[]; filter?: string }) {
  const f = filter.trim().toLowerCase();
  const shown = f ? items.filter((i) => i.question.toLowerCase().includes(f) || i.answer.toLowerCase().includes(f)) : items;
  if (!items.length) return <p className="mt-4">這個職缺還沒有定稿的答案。</p>;
  if (!shown.length) return <p className="mt-4">找不到「{filter}」，換個字試試。</p>;
  return (
    <ol className="mt-4" data-testid="finalized-list">
      {shown.map((i, k) => (
        <li key={k}>
          <details className="group border-t-2 border-night-3">
            <summary className="flex min-h-16 items-center gap-4 py-3 text-lg font-bold [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">{i.question}</span>
              <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45">＋</span>
            </summary>
            <p className="max-w-[36em] whitespace-pre-wrap pb-6 text-xl leading-9">{i.answer}</p>
          </details>
        </li>
      ))}
    </ol>
  );
}

function CodeCard({ card, onSolution, codeLanguage, compact }: { card: Card; onSolution?: (cardId: string, lang: CodeLanguage) => void; codeLanguage?: CodeLanguage; compact: boolean }) {
  const code = card.content.code!;
  const h = code.hint;
  const [lang, setLang] = useState<CodeLanguage>(codeLanguage ?? "python");
  const [open, setOpen] = useState(false);
  const sol = code.solutions[lang];
  const sections: { key: string; title: string; body: React.ReactNode }[] = h
    ? [
        { key: "testing", title: "這題在考什麼", body: h.testing },
        {
          key: "steps",
          title: "解法步驟",
          body: (
            <ol className="list-decimal space-y-1 pl-6">
              {h.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          ),
        },
        { key: "complexity", title: "時間與空間", body: h.complexity },
        {
          key: "edge",
          title: "邊界情況",
          body: (
            <ul className="list-disc space-y-1 pl-6">
              {h.edgeCases.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          ),
        },
        { key: "talk", title: "可以這樣講", body: h.talkTrack },
      ]
    : [];
  return (
    <article className={`arrive ${compact ? "cue-small" : ""}`} data-testid="prompt-card" data-card-id={card.id} data-source="code" data-status={card.status}>
      <p className="cue" data-len={cueSize(card.content.firstLine)} data-testid="card-first">
        {card.content.firstLine}
      </p>
      <p className="mt-3 flex flex-wrap gap-x-4 text-dim">
        <Source source="code" />
        {h && h.confidence !== "high" && <span>{T.confidence[h.confidence]}</span>}
      </p>
      {h?.uncertainNote && <p className="note mt-3">{h.uncertainNote}</p>}
      <div className="mt-6 max-w-[42em] space-y-5" data-testid="code-sections">
        {sections.map((s) => (
          <section key={s.key} data-testid={`code-${s.key}`}>
            <h4 className="font-bold text-dim">{s.title}</h4>
            <div className="mt-1 text-lg leading-8">{s.body}</div>
          </section>
        ))}
      </div>
      {onSolution && (
        <div className="rule mt-6 pt-5">
          <button
            className="btn btn-line"
            aria-expanded={open}
            onClick={() => {
              const next = !open;
              setOpen(next);
              if (next && !sol) onSolution(card.id, lang);
            }}
          >
            {open ? "收起程式碼" : "看完整程式碼"}
          </button>
          {open && (
            <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" onKeyDown={arrows} aria-label="程式語言">
              {CODE_LANGS.map((l) => (
                <button
                  key={l.id}
                  role="radio"
                  aria-checked={lang === l.id}
                  className="choice"
                  onClick={() => {
                    setLang(l.id);
                    if (!code.solutions[l.id]) onSolution(card.id, l.id);
                  }}
                >
                  {l.label}
                </button>
              ))}
            </div>
          )}
          {open && (
            <div className="mt-4" data-testid="code-solution" data-lang={lang}>
              {sol && !sol.code ? (
                <p data-testid="code-note">{sol.note || "這個語言沒有可以提供的程式碼。"}</p>
              ) : sol ? (
                <>
                  <pre className="overflow-x-auto bg-night-2 p-4 font-mono text-base leading-7" tabIndex={0} role="region" aria-label="程式碼">
                    <code>{sol.code}</code>
                  </pre>
                  {sol.note && <p className="mt-2 text-dim">{sol.note}</p>}
                </>
              ) : (
                <p className="text-dim">正在寫 {CODE_LANGS.find((l) => l.id === lang)?.label} 版本…</p>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
