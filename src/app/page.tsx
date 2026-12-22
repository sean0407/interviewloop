import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/Brand";
import { BRAND } from "@/config/brand";

const STAGES = [
  { no: "01", title: "面試前・準備", body: "上傳履歷、貼上職缺描述，三分鐘內拿到契合度摘要與 15–25 題預測題，每題都有用你真實經歷寫成的擬答。" },
  { no: "02", title: "面試前・練習", body: "AI 面試官用自然的聲音提問、依你的回答追問。把擬答修成自己的話，標記為「定稿」。" },
  { no: "03", title: "面試中・提示", body: "聽懂面試官的問題，先跳出你自己練過的定稿答案重點；沒準備過的題目才當場依履歷生成。" },
  { no: "04", title: "面試後・檢討", body: "五個面向的分數、逐題回饋與改寫示範，以及三個最該重練的題目。被問到的新題目一鍵加入題庫。" },
];

export default function Home() {
  return (
    <>
      <PublicHeader />
      <main className="mx-auto w-full max-w-6xl px-6">
        <section className="grid gap-12 pb-16 pt-10 md:grid-cols-[1.2fr_1fr] md:pt-20">
          <div className="reveal">
            <p className="folio mb-6">Interview Brief · 面試簡報</p>
            <h1 className="serif text-4xl font-bold leading-[1.25] md:text-6xl">
              你練過的答案，
              <br />
              會在面試當下
              <span className="relative whitespace-nowrap">
                <span className="relative z-10">準時出現。</span>
                <span className="absolute inset-x-0 bottom-1 -z-0 h-3 bg-brass/25" aria-hidden />
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-ink-2">
              {BRAND.name} 是給中文母語求職者的面試助手。面試前依你的履歷與職缺準備、練習；面試當下即時聽懂問題、提示你該講什麼；面試後幫你檢討。中文與英文面試都支援。
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/login" className="btn btn-primary">以邀請碼開始試用</Link>
              <Link href="/pricing" className="btn btn-ghost">看方案</Link>
            </div>
            <p className="mt-6 text-sm text-muted">提示視窗是一般的可見視窗，不做任何對螢幕分享或監考軟體隱藏的功能。是否能在面試中使用輔助工具，請先確認對方的規定。</p>
          </div>
          <aside className="panel reveal relative overflow-hidden p-6 [animation-delay:120ms]" aria-label="提示卡範例">
            <div className="night -m-6 p-6">
              <div className="mb-4 flex items-center justify-between">
                <span className="stamp src-finalized">你的定稿答案</span>
                <span className="font-mono text-xs text-[#8b95a5]">0.4 秒</span>
              </div>
              <p className="text-sm text-[#8b95a5]">面試官：可以介紹一下你最有成就感的專案嗎？</p>
              <p className="cue-first mt-3">把訂單系統的回應時間從 800ms 降到 250ms。</p>
              <ul className="mt-4 space-y-2">
                {["先說問題：尖峰時段使用者等太久", "我負責：查詢與索引的重新設計", "結果：錯誤率從 2.1% 降到 0.3%"].map((p) => (
                  <li key={p} className="cue-point flex gap-3 !text-base">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-src-finalized" />
                    {p}
                  </li>
                ))}
              </ul>
              <p className="mt-5 text-xs text-[#6b7686]">範例內容為虛構</p>
            </div>
          </aside>
        </section>

        <section className="rule grid gap-px pt-10 md:grid-cols-4">
          {STAGES.map((s, i) => (
            <article key={s.no} className="reveal p-5" style={{ animationDelay: `${200 + i * 80}ms` }}>
              <p className="font-mono text-sm text-brass">{s.no}</p>
              <h2 className="serif mt-2 text-xl font-bold">{s.title}</h2>
              <p className="mt-3 leading-7 text-ink-2">{s.body}</p>
            </article>
          ))}
        </section>

        <section className="mt-16 grid gap-8 md:grid-cols-3">
          {[
            ["練過的答案優先", "正式面試被問到準備過的題目，先顯示你自己修過的答案重點，不是陌生的當場生成稿。"],
            ["中文與雙語輔助", "中文面試、中英夾雜都能用；英文面試時可同步顯示問題的中文翻譯與關鍵詞註解。"],
            ["只用你的真實經歷", "擬答與提示中的公司、職稱、數字都必須出自你的履歷；缺素材時會請你補充，而不是替你編造。"],
          ].map(([h, b]) => (
            <div key={h} className="border-l-2 border-brass pl-5">
              <h3 className="serif text-lg font-bold">{h}</h3>
              <p className="mt-2 leading-7 text-ink-2">{b}</p>
            </div>
          ))}
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
