"use client";
// 首頁示範：面試前改答案、面試中看提示、面試後檢討，三步共用同一份內容。全部在瀏覽器裡執行，不送出任何資料。
import { arrows } from "@/components/arrows";
import { useEffect, useRef, useState } from "react";
import { cueFromAnswer } from "@/core/cue";
import { CueView } from "./CueView";

type Q = { q: string; answer: string; points: string[] };

const SAMPLES: Q[] = [
  {
    q: "可以介紹一下你最有成就感的專案嗎？",
    answer: "我把訂單系統的回應時間，從 800ms 降到 250ms。",
    points: ["尖峰時段，客人結帳要等很久", "我重新設計查詢和索引", "錯誤率也從 2.1% 降到 0.3%"],
  },
  {
    q: "同事不同意你的做法，你怎麼處理？",
    answer: "我會先聽懂他擔心什麼，再一起看數據。",
    points: ["導入自動化測試時，有人怕拖慢進度", "我先挑一個模組試做", "後來測試覆蓋率提升到 75%"],
  },
  {
    q: "為什麼想來我們公司？",
    answer: "我做過訂單系統，想把穩定度的經驗帶過來。",
    points: ["知道付款出錯的代價", "你們正在擴大後端團隊"],
  },
];

const STEPS = ["面試前", "面試中", "面試後"] as const;
const TYPE_MS = 55;

export function LoopDemo() {
  const [step, setStep] = useState(1);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState(() => SAMPLES.map((s) => s.answer));
  const [done, setDone] = useState([true, true, false]);
  const [asked, setAsked] = useState<number[]>([0]);
  const [heard, setHeard] = useState(SAMPLES[0].q.length); // 面試官的問題已經「聽到」幾個字
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => void (timer.current && clearInterval(timer.current)), []);

  const s = SAMPLES[i];
  const edited = answers[i] !== s.answer;
  const cue = cueFromAnswer(answers[i].trim() || "（還沒有答案）", edited ? [] : s.points);

  function ask(k: number) {
    setI(k);
    setAsked((a) => (a.includes(k) ? a : [...a, k]));
    if (timer.current) clearInterval(timer.current);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setHeard(SAMPLES[k].q.length);
    setHeard(0);
    let n = 0;
    timer.current = setInterval(() => {
      n++;
      setHeard(n);
      if (n >= SAMPLES[k].q.length && timer.current) clearInterval(timer.current);
    }, TYPE_MS);
  }

  /** 到「面試前」改這一題：停掉還在打字的動畫 */
  function pick(k: number) {
    if (timer.current) clearInterval(timer.current);
    setI(k);
    setHeard(SAMPLES[k].q.length);
  }

  return (
    <section id="try" aria-label="試用示範" className="scroll-mt-4" data-testid="loop-demo">
      <div className="flex" role="tablist" onKeyDown={arrows} aria-label="示範步驟">
        {STEPS.map((t, k) => (
          <button key={t} role="tab" id={`demo-tab-${k}`} aria-selected={step === k} aria-controls="demo-panel" className="choice flex-1 !min-h-14 text-lg [&+&]:-ml-0.5" onClick={() => setStep(k)}>
            {t}
          </button>
        ))}
      </div>

      <div id="demo-panel" role="tabpanel" aria-labelledby={`demo-tab-${step}`} className="min-h-[30rem]">
        {step === 0 && (
          <div className="grid gap-8 py-8 lg:grid-cols-[2fr_3fr]">
            <ul>
              {SAMPLES.map((x, k) => (
                <li key={x.q}>
                  <button className="line" aria-current={i === k ? "true" : undefined} onClick={() => pick(k)}>
                    <span className={`flex-1 ${i === k ? "font-bold" : ""}`}>{x.q}</span>
                    <span className="shrink-0 whitespace-nowrap">{done[k] ? <mark className="font-bold">已定稿</mark> : "未定稿"}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div>
              <label className="label" htmlFor="demo-answer">{s.q}</label>
              <textarea id="demo-answer" className="field text-lg" rows={4} maxLength={300} value={answers[i]} onChange={(e) => setAnswers((a) => a.map((v, k) => (k === i ? e.target.value : v)))} />
              <div className="mt-4 flex flex-wrap gap-3">
                <button className={`btn ${done[i] ? "btn-line" : "btn-hi"}`} onClick={() => setDone((d) => d.map((v, k) => (k === i ? !v : v)))}>
                  {done[i] ? "取消定稿" : "定稿"}
                </button>
                <button className="btn" onClick={() => { setStep(1); ask(i); }}>
                  看面試時的樣子
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="night flex min-h-[30rem] flex-col p-5 sm:p-10">
            <p className="text-dim sm:text-lg">
              面試官：{s.q.slice(0, heard)}
              {heard < s.q.length && <span aria-hidden>▍</span>}
            </p>
            <div className="flex-1" aria-live="polite">
              {heard >= s.q.length && (
                <div className="arrive" key={i}>
                  <CueView firstLine={cue.firstLine} points={cue.points} highlight={done[i]} />
                  {!done[i] && <p className="mt-5 text-dim">這題還沒定稿，所以沒有標黃</p>}
                </div>
              )}
            </div>
            <div className="mt-8 flex flex-wrap gap-3">
              <button className="btn btn-hi" onClick={() => ask((i + 1) % SAMPLES.length)}>面試官問下一題</button>
              <button className="btn btn-line" onClick={() => setStep(0)}>改這題的答案</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <ol className="py-8">
            {asked.map((k) => (
              <li key={k} className="line flex-wrap !items-start sm:flex-nowrap">
                <span className="w-full flex-1 sm:w-auto">
                  <b className="block">{SAMPLES[k].q}</b>
                  {done[k] ? "用了你的定稿答案" : "這題沒有定稿答案，下次先準備"}
                </span>
                <button className="btn btn-line btn-sm" onClick={() => { pick(k); setStep(0); }}>
                  {done[k] ? "再改一次" : "現在準備"}
                </button>
              </li>
            ))}
            {asked.length < SAMPLES.length && (
              <li className="line">
                <span className="flex-1">還有 {SAMPLES.length - asked.length} 題沒被問到</span>
                <button className="btn btn-sm" onClick={() => { setStep(1); ask(SAMPLES.findIndex((_, k) => !asked.includes(k))); }}>繼續面試</button>
              </li>
            )}
          </ol>
        )}
      </div>
      <p className="mt-3 text-sm text-muted">範例內容為虛構。你在這裡改的文字不會送出。</p>
    </section>
  );
}
