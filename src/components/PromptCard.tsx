"use client";
// 提示卡：電腦、手機、模擬面試的協助視窗共用。第一行最大、最先出現；來源用印章標籤一眼區分。
import { useState } from "react";
import { T, sourceClass } from "@/copy/zh";
import type { Card } from "@/core/live/engine";
import type { CodeLanguage } from "@/core/ai/schemas";

export type DisplayMode = "points" | "full";

const CODE_LANGS: { id: CodeLanguage; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "javascript", label: "JavaScript" },
  { id: "java", label: "Java" },
  { id: "cpp", label: "C++" },
  { id: "sql", label: "SQL" },
];

export function SourceStamp({ source }: { source: string }) {
  return (
    <span className={`stamp ${sourceClass(source)}`} data-testid="card-source" data-source={source}>
      {T.source[source] ?? source}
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
    <article className="reveal" data-testid="prompt-card" data-card-id={card.id} data-source={card.source} data-status={card.status} data-mode={mode}>
      <header className="mb-3 flex flex-wrap items-center gap-3">
        <SourceStamp source={card.source} />
        {c.confidence && <span className="text-sm text-src-draft" data-testid="card-confidence">{T.confidence[c.confidence]}</span>}
        {card.trigger !== "auto" && <span className="text-xs text-[#8b95a5]">{card.trigger === "manual" ? "手動觸發" : card.trigger === "typed" ? "打字輸入" : ""}</span>}
        {card.latencyFirstMs != null && <span className="ml-auto font-mono text-xs text-[#6b7585]" title="從問題結束到第一行出現">{(card.latencyFirstMs / 1000).toFixed(1)}s</span>}
      </header>
      <p className="mb-2 text-sm text-[#a9b1bd]" data-testid="card-question">
        問：{card.question}
      </p>
      <p className={compact ? "text-xl font-bold leading-snug text-[#fffaf0]" : "cue-first"} data-testid="card-first" aria-live="polite">
        {c.firstLine || (partial ? "…" : "")}
      </p>
      {/* 中譯最後才到，放在第一行下面，不會把正在唸的句子往下推 */}
      {zhAssist && c.translation && (
        <p className="mt-2 text-sm text-[#c9c3b5]" data-testid="card-translation">
          中譯：{c.translation}
        </p>
      )}
      {c.points && c.points.length > 0 && (
        <ul className="mt-4 space-y-2" data-testid="card-points">
          {c.points.map((p, i) => (
            <li key={i} className={`${compact ? "text-base leading-7 text-[#e9e4d8]" : "cue-point"} flex gap-3`}>
              <span className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-src-draft" aria-hidden />
              <span>
                {p}
                {zhAssist && c.glossary?.length ? <Gloss text={p} glossary={c.glossary} /> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {partial && c.firstLine && (
        <p className="mt-4 flex items-center gap-2 text-sm text-[#8b95a5]" data-testid="card-streaming">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-src-generated motion-reduce:animate-none" aria-hidden />
          後續重點整理中，可以先開口
        </p>
      )}
      {c.experience && (
        <p className="mt-4 border-l-2 border-src-finalized pl-3 text-base leading-7 text-[#d9e8df]" data-testid="card-experience">
          <span className="mr-2 text-xs font-bold tracking-wider text-src-finalized">可用經歷</span>
          {c.experience}
        </p>
      )}
      {c.stallLine && (
        <p className="mt-3 text-base text-[#f0c9bd]" data-testid="card-stall">
          <span className="mr-2 text-xs font-bold tracking-wider text-src-knowledge">沒把握時可以說</span>
          {c.stallLine}
        </p>
      )}
      {c.missingFacts && c.missingFacts.length > 0 && (
        <div className="mt-3 rounded border border-src-draft/40 p-3 text-sm text-[#e9d6a8]" data-testid="card-missing">
          <span className="font-bold">素材不足，需要你自己補充：</span>
          {c.missingFacts.join("；")}
        </div>
      )}
      {c.full && (
        <div className="mt-4">
          {mode === "points" && (
            <button className="text-sm text-src-generated underline-offset-4 hover:underline" onClick={() => setShowFull((v) => !v)} aria-expanded={showFull}>
              {showFull ? "收合完整示範回答" : "展開完整示範回答"}
            </button>
          )}
          {fullVisible && (
            <p className={`${mode === "full" ? "" : "mt-2"} whitespace-pre-wrap text-lg leading-8 text-[#e9e4d8]`} data-testid="card-full">
              {c.full}
            </p>
          )}
        </div>
      )}
      {card.source === "unavailable" && (
        <div className="mt-4" data-testid="card-unavailable">
          <p className="text-base text-[#e9d6a8]">{c.error ?? "提示服務暫時無法使用。以下是你的定稿答案，可以直接參考。"}</p>
          <FinalizedList items={c.finalizedList ?? []} />
        </div>
      )}
    </article>
  );
}

function Gloss({ text, glossary }: { text: string; glossary: { term: string; zh: string }[] }) {
  const hits = glossary.filter((g) => text.toLowerCase().includes(g.term.toLowerCase()));
  if (!hits.length) return null;
  return <span className="ml-2 text-sm text-[#a9b1bd]">（{hits.map((g) => `${g.term}＝${g.zh}`).join("、")}）</span>;
}

export function FinalizedList({ items, filter = "" }: { items: { question: string; answer: string }[]; filter?: string }) {
  const f = filter.trim().toLowerCase();
  const shown = f ? items.filter((i) => i.question.toLowerCase().includes(f) || i.answer.toLowerCase().includes(f)) : items;
  if (!items.length) return <p className="mt-2 text-sm text-[#8b95a5]">這個職缺還沒有定稿答案。準備時把擬答標記為定稿，這裡就會出現。</p>;
  return (
    <ol className="mt-3 space-y-3" data-testid="finalized-list">
      {shown.map((i, k) => (
        <li key={k} className="rounded border border-night-3 p-3">
          <p className="text-sm text-[#a9b1bd]">{i.question}</p>
          <p className="mt-1 whitespace-pre-wrap text-base leading-7 text-[#fffaf0]">{i.answer}</p>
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
            <ol className="list-decimal space-y-1 pl-5">
              {h.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          ),
        },
        { key: "complexity", title: "時間與空間效率", body: h.complexity },
        {
          key: "edge",
          title: "邊界情況",
          body: (
            <ul className="list-disc space-y-1 pl-5">
              {h.edgeCases.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          ),
        },
        { key: "talk", title: "思路講法", body: h.talkTrack },
      ]
    : [];
  return (
    <article className="reveal" data-testid="prompt-card" data-card-id={card.id} data-source="code" data-status={card.status}>
      <header className="mb-3 flex flex-wrap items-center gap-3">
        <SourceStamp source="code" />
        {h && <span className="text-sm text-src-draft">{T.confidence[h.confidence]}</span>}
      </header>
      <p className={compact ? "text-xl font-bold text-[#fffaf0]" : "cue-first"} data-testid="card-first">
        {card.content.firstLine}
      </p>
      {h?.uncertainNote && <p className="mt-2 text-sm text-[#f0c9bd]">{h.uncertainNote}</p>}
      <div className="mt-4 space-y-4" data-testid="code-sections">
        {sections.map((s) => (
          <section key={s.key} data-testid={`code-${s.key}`}>
            <h4 className="text-xs font-bold tracking-wider text-src-generated">{s.title}</h4>
            <div className="mt-1 text-lg leading-8 text-[#e9e4d8]">{s.body}</div>
          </section>
        ))}
      </div>
      {onSolution && (
        <div className="mt-5 border-t border-night-3 pt-4">
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="程式語言">
            {CODE_LANGS.map((l) => (
              <button
                key={l.id}
                role="radio"
                aria-checked={lang === l.id}
                className={`rounded-full border px-3 py-1 text-sm ${lang === l.id ? "border-src-generated bg-src-generated/15 text-[#fffaf0]" : "border-night-3 text-[#a9b1bd]"}`}
                onClick={() => {
                  setLang(l.id);
                  if (open && !code.solutions[l.id]) onSolution(card.id, l.id);
                }}
              >
                {l.label}
              </button>
            ))}
            <button
              className="btn btn-ghost ml-auto !min-h-9 text-sm"
              aria-expanded={open}
              onClick={() => {
                const next = !open;
                setOpen(next);
                if (next && !sol) onSolution(card.id, lang);
              }}
            >
              {open ? "收合程式碼" : "展開完整程式碼"}
            </button>
          </div>
          {open && (
            <div className="mt-3" data-testid="code-solution" data-lang={lang}>
              {sol && !sol.code ? (
                <p className="text-sm text-[#e9d6a8]" data-testid="code-note">{sol.note || "這個語言沒有可提供的程式碼。"}</p>
              ) : sol ? (
                <>
                  <pre className="overflow-x-auto rounded bg-[#0a0d12] p-4 font-mono text-sm leading-6 text-[#e6edf3]">
                    <code>{sol.code}</code>
                  </pre>
                  {sol.note && <p className="mt-2 text-sm text-[#a9b1bd]">{sol.note}</p>}
                </>
              ) : (
                <p className="text-sm text-[#8b95a5]">產生 {CODE_LANGS.find((l) => l.id === lang)?.label} 程式碼中…</p>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
