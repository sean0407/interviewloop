"use client";
import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { T } from "@/copy/zh";
import { addQuestion, deleteQuestion, updateQuestion } from "../actions";

export type QuestionView = {
  id: string;
  category: string;
  text: string;
  why: string;
  keyPoints: string[];
  draft: string | null;
  pitfalls: string[];
  missingFacts: string[];
  confidence: "high" | "medium" | "low" | null;
  status: "draft" | "finalized";
  origin: string;
};

const ORDER = ["intro", "behavioral", "professional", "situational", "reverse"];

export function BankSection({ jobId, questions, draftLimit, bankStatus, children }: { jobId: string; questions: QuestionView[]; draftLimit: number | null; bankStatus: string; children: ReactNode }) {
  const [filter, setFilter] = useState<string>("all");
  const shown = questions.filter((q) => filter === "all" || (filter === "finalized" ? q.status === "finalized" : q.category === filter));
  const finalized = questions.filter((q) => q.status === "finalized").length;
  return (
    <section aria-labelledby="bank-h" data-testid="bank">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="folio">Question bank</p>
          <h2 id="bank-h" className="serif text-2xl font-bold">預測題庫與擬答</h2>
          <p className="mt-1 text-sm text-ink-2">
            {questions.length} 題・已定稿 {finalized} 題。定稿的答案是正式面試時提示卡的第一優先來源。
          </p>
        </div>
        {children}
      </div>
      {bankStatus === "generating" && <p className="mt-3 text-sm text-brass">題庫產生中…</p>}
      {draftLimit != null && questions.length > draftLimit && (
        <p className="mt-3 rounded border border-brass/40 bg-brass/5 p-3 text-sm">
          免費方案只顯示前 {draftLimit} 題的完整擬答。<Link href="/pricing" className="underline">看方案</Link>
        </p>
      )}
      {questions.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2 text-sm" role="tablist" aria-label="篩選題目">
          {["all", "finalized", ...ORDER].map((k) => (
            <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={`rounded-full border px-3 py-1 ${filter === k ? "border-ink bg-ink text-chalk" : "border-rule hover:border-ink-2"}`}>
              {k === "all" ? "全部" : k === "finalized" ? "已定稿" : T.qCategory[k]}
            </button>
          ))}
        </div>
      )}
      <ol className="mt-4 space-y-3">
        {shown.map((q) => (
          <QuestionItem key={q.id} q={q} />
        ))}
      </ol>
      <AddQuestion jobId={jobId} />
    </section>
  );
}

function QuestionItem({ q }: { q: QuestionView }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(q.draft ?? "");
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const finalized = q.status === "finalized";
  return (
    <li className={`panel overflow-hidden ${finalized ? "border-l-4 !border-l-pine" : ""}`} data-testid="question" data-status={q.status}>
      <button className="flex w-full flex-col items-start justify-between gap-2 p-4 text-left sm:flex-row sm:gap-4" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <span className="text-xs text-muted">{T.qCategory[q.category]}{q.origin === "live_asked" ? "・正式面試被問到" : ""}</span>
          <span className="mt-0.5 block font-semibold leading-7">{q.text}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {q.confidence && <span className="tag text-brass">{T.confidence[q.confidence].split("，")[0]}</span>}
          {finalized ? <span className="tag text-pine">已定稿</span> : <span className="tag text-muted">擬答</span>}
        </span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-rule px-4 pb-4 pt-3 text-sm">
          {q.why && (
            <p>
              <span className="label inline">為什麼會問：</span>
              {q.why}
            </p>
          )}
          {q.keyPoints.length > 0 && (
            <div>
              <h4 className="label">回答重點</h4>
              <ul className="list-disc space-y-1 pl-5">
                {q.keyPoints.map((k, i) => (
                  <li key={i}>{k}</li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <h4 className="label">擬答</h4>
            {q.draft == null ? (
              <p className="text-muted">此方案未開放這題的完整擬答。</p>
            ) : editing ? (
              <textarea className="field leading-7" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="編輯擬答" />
            ) : (
              <p className="whitespace-pre-wrap leading-7">{q.draft || <span className="text-muted">（素材不足，請先補充下面的事實，再自己寫下答案）</span>}</p>
            )}
          </div>
          {q.confidence && <p className="text-brass">{T.confidence[q.confidence]}</p>}
          {q.missingFacts.length > 0 && (
            <div className="rounded border border-brass/40 bg-brass/5 p-3">
              <h4 className="label text-brass">需要你補充的事實</h4>
              <ul className="list-disc space-y-1 pl-5">
                {q.missingFacts.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          )}
          {q.pitfalls.length > 0 && (
            <p className="text-ink-2">
              <span className="label inline">常見失分點：</span>
              {q.pitfalls.join("；")}
            </p>
          )}
          {err && <p className="text-rust">{err}</p>}
          {q.draft != null && (
            <div className="flex flex-wrap gap-2">
              {editing ? (
                <>
                  <button
                    className="btn btn-primary !min-h-9"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const r = await updateQuestion(q.id, { draft });
                        setErr(r.error);
                        if (!r.error) setEditing(false);
                      })
                    }
                  >
                    儲存
                  </button>
                  <button className="btn btn-ghost !min-h-9" onClick={() => setEditing(false)}>取消</button>
                </>
              ) : (
                <button className="btn btn-ghost !min-h-9" onClick={() => setEditing(true)}>編輯擬答</button>
              )}
              <button
                className={`btn !min-h-9 ${finalized ? "btn-ghost" : "btn-brass"}`}
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await updateQuestion(q.id, { status: finalized ? "draft" : "finalized", ...(editing ? { draft } : {}) });
                    setErr(r.error);
                    setEditing(false);
                  })
                }
              >
                {finalized ? "取消定稿" : "標記為定稿"}
              </button>
              <button
                className="btn btn-danger !min-h-9"
                disabled={pending}
                onClick={() => {
                  if (confirm("刪除這一題？")) start(() => deleteQuestion(q.id));
                }}
              >
                刪除
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function AddQuestion({ jobId }: { jobId: string }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      className="mt-4 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          await addQuestion(jobId, text);
          setText("");
        });
      }}
    >
      <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="自己加一題（例如朋友說這家公司常問的題目）" aria-label="新增題目" />
      <button className="btn btn-ghost shrink-0" disabled={pending || text.trim().length < 2}>新增</button>
    </form>
  );
}
