"use client";
import { arrows } from "@/components/arrows";
import { useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CueView } from "@/components/CueView";
import { Sheet } from "@/components/Sheet";

const LONG = "我把訂單系統的平均回應時間從 800ms 降到 250ms，尖峰時段的錯誤率也從 2.1% 降到 0.3%，之後再把做法寫成文件分享給其他三個團隊。";

function Buttons() {
  return (
    <div className="space-y-3">
      {["btn btn-hi", "btn", "btn btn-line", "btn btn-danger", "btn btn-line btn-sm"].map((c) => (
        <div key={c} className="flex flex-wrap items-center gap-3">
          <button className={c}>定稿</button>
          <button className={c} disabled>不能按</button>
          <button className={c} aria-busy disabled>處理中…</button>
          <code className="text-sm">{c}</code>
        </div>
      ))}
      <a href="#main" className="link">文字連結</a>
    </div>
  );
}

function Fields({ id }: { id: string }) {
  const [pick, setPick] = useState(0);
  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor={`${id}-a`}>公司</label>
        <input id={`${id}-a`} className="field" placeholder="還沒填" />
      </div>
      <div>
        <label className="label" htmlFor={`${id}-b`}>邀請碼（有錯）</label>
        <input id={`${id}-b`} className="field" aria-invalid defaultValue="IL-ABCD-0000" aria-describedby={`${id}-e`} />
        <p id={`${id}-e`} className="mt-1 text-bad">邀請碼無效。請對照收到的訊息，看有沒有打錯。</p>
      </div>
      <div>
        <label className="label" htmlFor={`${id}-c`}>職務類別（不能改）</label>
        <select id={`${id}-c`} className="field" disabled><option>科技業</option></select>
      </div>
      <div role="radiogroup" onKeyDown={arrows} aria-label="長度" className="flex flex-wrap gap-2">
        {["5 分鐘", "10 分鐘", "20 分鐘"].map((t, i) => (
          <button key={t} type="button" role="radio" aria-checked={pick === i} className="choice" onClick={() => setPick(i)}>{t}</button>
        ))}
        <button type="button" role="radio" aria-checked={false} className="choice" disabled>不能選</button>
      </div>
      <p className="note">一般提醒，一句話。</p>
      <p className="note note-bad">出錯了，說明下一步。</p>
      <div className="meter"><span style={{ transform: "scaleX(0.6)" }} /></div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="display mb-4 text-2xl">{title}</h2>
      {children}
    </section>
  );
}

export function Showcase() {
  const [open, setOpen] = useState(false);
  return (
    <main className="page" data-testid="dev-ui" id="main">
      <h1 className="title">元件總覽</h1>
      <Section title="按鈕"><Buttons /></Section>
      <Section title="表單"><Fields id="day" /></Section>
      <Section title="面板">
        <div className="flex flex-wrap gap-3">
          <button className="btn" onClick={() => setOpen(true)}>打開面板</button>
          <ConfirmButton title="刪除這個職缺？" detail="題目、答案和紀錄會一起刪除，無法復原。" yes="刪除" onConfirm={() => {}}>刪除職缺</ConfirmButton>
        </div>
        <Sheet open={open} onClose={() => setOpen(false)} label="範例面板"><h3 className="display text-xl">面板標題</h3></Sheet>
      </Section>
      <Section title="清單">
        <a href="#main" className="line"><span className="flex-1">可以點的一列</span><mark className="font-bold">已定稿</mark></a>
        <p className="rule py-6">沒有資料時的一句話。</p>
      </Section>
      <div className="night -mx-5 mt-12 p-5 pb-12">
        <Section title="黑底"><Buttons /><div className="mt-6"><Fields id="night" /></div></Section>
        <Section title="提示：自己的定稿"><CueView question="面試官：最有成就感的專案？" firstLine="我把回應時間降到 250ms。" points={["重新設計索引", "尖峰錯誤率也下降"]} highlight /></Section>
        <Section title="提示：現場產生、長文字"><CueView firstLine={LONG} points={[LONG, "第二點"]} highlight={false} /></Section>
      </div>
    </main>
  );
}
