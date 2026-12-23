"use client";
// 準備頁的主體：左邊題目清單，右邊改答案，下面直接看到面試時的樣子。改了自動儲存。
// 選到哪一題記在網址（?q=），手機按返回會回到清單。
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { T } from "@/copy/zh";
import { attempt } from "@/components/attempt";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CueView } from "@/components/CueView";
import { cueFromAnswer } from "@/core/cue";
import { answerDraft, sameAnswer, type AnswerText } from "@/lib/drafts";
import { addQuestion, deleteQuestion, updateQuestion } from "../actions";
import { GenerateBankButton } from "./JobControls";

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

const OFFLINE = "連線中斷，還沒儲存。內容還在這裡，連線恢復後再按一次。";
const FILTERS = ["all", "todo", "intro", "behavioral", "professional", "situational", "reverse"];

export function BankSection({ jobId, questions, draftLimit, bankStatus }: { jobId: string; questions: QuestionView[]; draftLimit: number | null; bankStatus: string }) {
  const params = useSearchParams();
  const [filter, setFilter] = useState("all");
  const picked = questions.find((q) => q.id === params.get("q")) ?? null;
  // 沒點清單、直接改右邊那一題時，記住是哪一題；定稿後不會自己跳走
  const [touched, setTouched] = useState<string | null>(null);
  const current = picked ?? questions.find((q) => q.id === touched) ?? questions.find((q) => q.status !== "finalized") ?? questions[0] ?? null;
  const finalized = questions.filter((q) => q.status === "finalized").length;
  // 正在看的那一題留在清單裡，定稿後不會突然消失
  const shown = questions.filter((q) => filter === "all" || (filter === "todo" ? q.status !== "finalized" || q.id === picked?.id : q.category === filter));

  function open(id: string | null) {
    const url = id ? `?q=${id}` : location.pathname;
    // 從清單進到題目才多一筆返回紀錄；題目之間切換不堆疊
    if (id && !picked) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
    if (!matchMedia("(max-width: 63.99rem)").matches) return;
    // 手機的清單和答案是兩個畫面：換過去時焦點也要跟著過去
    requestAnimationFrame(() => {
      if (id) document.getElementById("questions")?.scrollIntoView({ block: "start" });
      const to = id ? document.getElementById("answer-title") : document.getElementById(`pick-${picked?.id}`);
      to?.focus({ preventScroll: !!id });
    });
  }

  if (!questions.length)
    return (
      <section aria-labelledby="bank-h" data-testid="bank">
        <h2 id="bank-h" className="title">面試官可能會問什麼？</h2>
        <p className="mt-2 max-w-[32em]">依你的履歷和這份職缺，整理出題目和答案草稿。</p>
        <div className="mt-5">
          <GenerateBankButton jobId={jobId} hasBank={false} generating={bankStatus === "generating"} />
        </div>
      </section>
    );

  return (
    <section id="questions" aria-labelledby="bank-h" data-testid="bank" className="scroll-mt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h2 id="bank-h" className="title">題目</h2>
        <p data-testid="bank-progress">
          {questions.length} 題，已定稿 {finalized} 題
        </p>
      </div>
      <div className="mt-3 h-3 bg-paper-2" aria-hidden>
        <div className="h-full origin-left bg-hi transition-transform duration-300" style={{ transform: `scaleX(${finalized / questions.length})` }} />
      </div>
      {draftLimit != null && questions.length > draftLimit && (
        <p className="note mt-4">
          免費方案只看得到前 {draftLimit} 題的答案草稿。<Link href="/pricing" className="link">看剩餘時間與方案</Link>
        </p>
      )}

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-8 lg:grid-cols-[minmax(17rem,4fr)_minmax(0,6fr)]">
        <div className={picked ? "hidden lg:block" : ""}>
          <label className="sr-only" htmlFor="q-filter">篩選題目</label>
          <select id="q-filter" className="field" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {FILTERS.map((k) => (
              <option key={k} value={k}>
                {k === "all" ? "全部題目" : k === "todo" ? "未定稿" : T.qCategory[k]}（{questions.filter((q) => k === "all" || (k === "todo" ? q.status !== "finalized" : q.category === k)).length}）
              </option>
            ))}
          </select>
          <ol className="mt-4 lg:max-h-[70vh] lg:overflow-y-auto">
            {shown.map((q) => (
              <li key={q.id} data-testid="question" data-status={q.status}>
                <button id={`pick-${q.id}`} className={`line ${q.id === current?.id ? "lg:bg-paper-2" : ""}`} aria-current={q.id === current?.id ? "true" : undefined} onClick={() => open(q.id)}>
                  <span className={`line-clamp-3 min-w-0 flex-1 px-1 ${q.id === current?.id ? "lg:font-bold" : ""}`}>{q.text}</span>
                  <span className="shrink-0 whitespace-nowrap pr-1 text-sm">{q.status === "finalized" ? <mark className="font-bold">已定稿</mark> : "未定稿"}</span>
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="rule py-6">{filter === "todo" ? "全部都定稿了。" : "這一類沒有題目。"}</li>}
          </ol>
          <AddQuestion jobId={jobId} onAdded={() => setFilter("all")} />
          <div className="mt-3">
            <GenerateBankButton jobId={jobId} hasBank generating={bankStatus === "generating"} />
          </div>
        </div>
        {current && (
          <div className={picked ? "" : "hidden lg:block"}>
            <button className="link mb-2 lg:hidden" onClick={() => open(null)}>回題目清單</button>
            <Answer key={current.id} q={current} next={nextOf(questions, current)} onOpen={open} onTouch={() => setTouched(current.id)} />
          </div>
        )}
      </div>
    </section>
  );
}

/** 下一題：往後找第一個還沒定稿的，找不到再從頭找 */
function nextOf(all: QuestionView[], cur: QuestionView): string | null {
  const i = all.findIndex((q) => q.id === cur.id);
  return [...all.slice(i + 1), ...all.slice(0, i)].find((q) => q.status !== "finalized")?.id ?? null;
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

function Answer({ q, next, onOpen, onTouch }: { q: QuestionView; next: string | null; onOpen: (id: string | null) => void; onTouch: () => void }) {
  const [opened] = useState({ draft: q.draft ?? "", points: q.keyPoints.join("\n") }); // 打開時的內容，可以還原
  const [draft, setDraft] = useState(opened.draft);
  const [points, setPoints] = useState(opened.points);
  const [save, setSave] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [other, setOther] = useState<AnswerText | null>(null); // 這個分頁沒存到的舊版本
  const [pending, start] = useTransition();
  const finalized = q.status === "finalized";
  const cue = cueFromAnswer(draft.trim(), lines(points));

  /** 存不進去的內容直接說哪裡超過，不偷偷截斷 */
  function problem(now: { draft: string; points: string }): string | null {
    const p = lines(now.points);
    if (now.draft.length > 5000) return `答案太長，請刪掉 ${now.draft.length - 5000} 個字。`;
    if (p.length > 8) return `重點最多 8 行，現在有 ${p.length} 行。`;
    if (p.some((x) => x.length > 300)) return "有一行重點超過 300 字，請縮短或分成兩行。";
    if (finalized && !now.draft.trim()) return "已定稿的答案不能是空的。不用這題的話，請先取消定稿。";
    return null;
  }

  // 自動儲存：停筆 0.8 秒、離開欄位或換題時送出；一次只送一筆，後面的等前一筆回來再送最新內容
  const latest = useRef(opened);
  const stored = useRef(opened);
  const busy = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function flush(): Promise<boolean> {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (busy.current) await busy.current;
    const now = latest.current;
    if (now.draft === stored.current.draft && now.points === stored.current.points) {
      answerDraft.settled(q.id, now);
      setSave("idle");
      setErr(null);
      return true;
    }
    const bad = problem(now);
    if (bad) {
      setErr(bad);
      setSave("error");
      return false;
    }
    setSave("saving");
    busy.current = attempt(() => updateQuestion(q.id, { draft: now.draft, key_points: lines(now.points) }), OFFLINE)
      .then((r) => {
        if (!r.error) {
          stored.current = now;
          answerDraft.saved(q.id, now);
        }
        setErr(r.error);
        setSave(r.error ? "error" : latest.current === now ? "saved" : "dirty");
        return !r.error;
      });
    const ok = await busy.current;
    busy.current = null;
    return ok;
  }
  function edit(patch: Partial<{ draft: string; points: string }>) {
    latest.current = { ...latest.current, ...patch };
    answerDraft.write(q.id, latest.current, stored.current); // 沒存成功就換題、離開或重新整理，回來時還在
    onTouch();
    if (patch.draft != null) setDraft(patch.draft);
    if (patch.points != null) setPoints(patch.points);
    setSave("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 800);
  }
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  const editRef = useRef(edit);
  useEffect(() => {
    editRef.current = edit;
  });
  useEffect(() => {
    const kept = answerDraft.read(q.id);
    if (!kept) return;
    // 別的分頁或裝置已經存過新的版本時不能直接蓋掉，讓使用者自己選
    const id = requestAnimationFrame(() => (sameAnswer(kept.base, stored.current) ? editRef.current({ draft: kept.draft, points: kept.points }) : sameAnswer(kept, stored.current) ? answerDraft.forget(q.id) : setOther({ draft: kept.draft, points: kept.points })));
    return () => cancelAnimationFrame(id);
  }, [q.id]);
  useEffect(() => {
    // 還沒存完就關掉分頁時，讓瀏覽器先問一聲
    const warn = (e: BeforeUnloadEvent) => {
      if (latest.current.draft !== stored.current.draft || latest.current.points !== stored.current.points) e.preventDefault();
    };
    addEventListener("beforeunload", warn);
    return () => {
      removeEventListener("beforeunload", warn);
      void flushRef.current();
    };
  }, []);

  return (
    <article data-testid="answer" data-status={q.status}>
      <h3 id="answer-title" tabIndex={-1} className="display text-2xl outline-none lg:text-3xl">{q.text}</h3>
      {q.origin === "live_asked" && <p className="mt-2 font-bold">正式面試被問過</p>}

      {q.confidence && q.confidence !== "high" && !finalized && <p className="mt-2 font-bold">{T.confidence[q.confidence]}</p>}

      {q.draft == null ? (
        <p className="note mt-5">這題的答案草稿不在免費方案裡。</p>
      ) : (
        <>
          {other && (
            <div className="note mt-5" role="status" data-testid="other-version">
              <p>這題在別的地方存過新的版本。這裡還有一份沒存到的：</p>
              <p className="my-2 line-clamp-4 whitespace-pre-wrap">{other.draft || other.points}</p>
              <div className="flex flex-wrap gap-4">
                <button className="link" onClick={() => { edit(other); setOther(null); }}>改用這一份</button>
                <button className="link" onClick={() => { answerDraft.forget(q.id); setOther(null); }}>不用了</button>
              </div>
            </div>
          )}
          <label className="label mt-5" htmlFor={`d-${q.id}`}>你的答案</label>
          <textarea id={`d-${q.id}`} className="field text-lg [field-sizing:content] min-h-40" rows={5} maxLength={5000} value={draft} placeholder="用你平常講話的方式寫" onChange={(e) => edit({ draft: e.target.value })} onBlur={() => void flush()} />
          <label className="label mt-4" htmlFor={`p-${q.id}`}>重點（一行一個）</label>
          <textarea id={`p-${q.id}`} className="field [field-sizing:content] min-h-24" rows={3} value={points} onChange={(e) => edit({ points: e.target.value })} onBlur={() => void flush()} />

          {q.missingFacts.length > 0 && !finalized && <Facts facts={q.missingFacts} onAdd={(t) => edit({ draft: `${draft.trimEnd()}${draft.trim() ? "\n" : ""}${t}` })} />}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {finalized ? (
              <>
                {next && <button className="btn btn-hi" onClick={() => onOpen(next)}>下一題</button>}
                <button className="btn btn-line" disabled={pending} aria-busy={pending} onClick={() => { onTouch(); start(async () => setErr((await attempt(() => updateQuestion(q.id, { status: "draft" }), OFFLINE)).error)); }}>取消定稿</button>
              </>
            ) : (
              <>
                <button
                  className="btn btn-hi"
                  disabled={pending || !draft.trim()}
                  aria-busy={pending}
                  onClick={() => {
                    onTouch();
                    start(async () => {
                      if (!(await flush())) return;
                      setErr((await attempt(() => updateQuestion(q.id, { status: "finalized" }), OFFLINE)).error);
                    });
                  }}
                >
                  定稿
                </button>
                {next && <button className="btn btn-line" onClick={() => onOpen(next)}>先跳過</button>}
              </>
            )}
            <span className="text-muted" role="status" data-testid="save-state">
              {save === "saving" || save === "dirty" ? "儲存中…" : save === "saved" ? "已儲存" : ""}
            </span>
            {save === "error" && <button className="link" onClick={() => void flush()}>儲存</button>}
            {(draft !== opened.draft || points !== opened.points) && <button className="link" onClick={() => edit(opened)}>還原</button>}
          </div>
          {err && <p className="mt-3 text-bad" role="alert">{err}</p>}

          {draft.trim() && (
            <div className="night mt-8 p-5 sm:p-8" data-testid="cue-preview">
              <p className="text-dim">{finalized ? "面試官問到這題時，你會看到" : "面試官問到這題時，你會看到（定稿後才標黃）"}</p>
              <CueView small firstLine={cue.firstLine} points={cue.points} highlight={finalized} />
            </div>
          )}
        </>
      )}

      <div className="mt-8">
        {(q.why || q.pitfalls.length > 0) && (
          <details className="group rule">
            <summary className="flex min-h-14 items-center font-bold [&::-webkit-details-marker]:hidden">面試官想知道什麼<span aria-hidden className="display ml-auto text-2xl transition-transform group-open:rotate-45">＋</span></summary>
            <div className="space-y-3 pb-5">
              {q.why && <p>{q.why}</p>}
              {q.pitfalls.length > 0 && <p>容易扣分：{q.pitfalls.join("；")}</p>}
            </div>
          </details>
        )}
        <div className="rule pt-4">
          <ConfirmButton className="link text-bad" title="刪除這一題？" detail="題目和你寫的答案會一起刪除，無法復原。" yes="刪除" pendingText="刪除中…" testId="delete-question" onConfirm={async () => {
            const r = await deleteQuestion(q.id);
            if (r.error) return r;
            latest.current = stored.current; // 刪掉的題目不用再存
            answerDraft.forget(q.id);
            onOpen(null);
          }}>
            刪除這一題
          </ConfirmButton>
        </div>
      </div>
    </article>
  );
}

/** 答案裡缺的事實：在這裡填，按一下就接到答案後面 */
function Facts({ facts, onAdd }: { facts: string[]; onAdd: (text: string) => void }) {
  const [values, setValues] = useState<string[]>(() => facts.map(() => ""));
  const [added, setAdded] = useState<number[]>([]);
  const left = facts.map((f, i) => [f, i] as const).filter(([, i]) => !added.includes(i));
  if (!left.length) return null;
  return (
    <div className="note mt-5 space-y-4" data-testid="missing-facts">
      <p className="font-bold">補上這些，答案會更具體</p>
      {left.map(([f, i]) => (
        <form
          key={i}
          onSubmit={(e) => {
            e.preventDefault();
            if (!values[i].trim()) return;
            onAdd(values[i].trim());
            setAdded((a) => [...a, i]);
          }}
        >
          <label className="mb-1 block" htmlFor={`fact-${i}`}>{f}</label>
          <div className="flex flex-wrap gap-2">
            <input id={`fact-${i}`} className="field min-w-0 flex-1 basis-48" value={values[i]} onChange={(e) => setValues((v) => v.map((x, k) => (k === i ? e.target.value : x)))} />
            <button className="btn shrink-0" disabled={!values[i].trim()}>加進答案</button>
          </div>
        </form>
      ))}
    </div>
  );
}

function AddQuestion({ jobId, onAdded }: { jobId: string; onAdded: () => void }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="rule pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await attempt(() => addQuestion(jobId, text), "連線中斷，還沒加入。請再按一次。");
          setErr(r.error);
          if (!r.error) {
            setText("");
            onAdded();
          }
        });
      }}
    >
      <label className="label" htmlFor="new-q">自己加一題</label>
      <div className="flex gap-2">
        <input id="new-q" className="field min-w-0" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
        <button className="btn shrink-0" disabled={pending || text.trim().length < 2} aria-busy={pending}>加入</button>
      </div>
      {err && <p className="mt-2 text-bad" role="alert">{err}</p>}
    </form>
  );
}
