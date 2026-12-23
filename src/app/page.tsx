import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/Brand";
import { LoopDemo } from "@/components/LoopDemo";
import { BRAND } from "@/config/brand";
import { publicPage, siteUrl } from "@/lib/site";

const description = "給台灣求職者的 AI 面試助手。依履歷和職缺準備題目、練習模擬面試，正式面試時聽到問題就顯示你自己練過的答案。中文和英文面試都能用，目前免費，需要邀請碼。";

export const metadata = publicPage("/", undefined, description);

const FACTS: [string, string][] = [
  ["會編造經歷嗎？", "公司、職稱和數字會和你的資料比對，找不到出處就拿掉，缺的會請你補。其他內容仍可能出錯，定稿前請自己看過。"],
  ["會錄下面試官的聲音嗎？", "不會。聲音只用來即時轉成文字，不保存。你自己的錄音也預設關閉。"],
  ["面試官看得到這個視窗嗎？", "分享螢幕時看得到。這是一般視窗，沒有隱藏功能。面試能不能用輔助工具，請先問清楚對方的規定。"],
  ["英文面試能用嗎？", "可以。提示是英文，並附上問題的中文翻譯。"],
  ["要付費嗎？", "目前免費，需要邀請碼。"],
];

export default function Home() {
  const ld = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: BRAND.name,
    url: siteUrl(),
    description,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, macOS",
    inLanguage: "zh-Hant-TW",
    offers: { "@type": "Offer", price: "0", priceCurrency: "TWD" },
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <PublicHeader night />
      <main id="main">
      <div className="night">
        <div className="gutter mx-auto flex min-h-[calc(100svh-8rem)] max-w-[84rem] flex-col justify-center gap-6 pb-16 pt-6">
          <h1 className="hero">
            你練過的答案，
            <br />
            面試時<mark>直接看到。</mark>
          </h1>
          <p className="max-w-[32em] text-dim sm:text-xl">聽到面試官的問題，畫面就跳出你自己準備好的重點。</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/login" className="btn btn-hi">用邀請碼開始</Link>
            <a href="#try" className="btn btn-line">先試一題</a>
          </div>
        </div>
      </div>
      <div className="page">
        <LoopDemo />
        <section className="mt-20 grid gap-8 lg:grid-cols-[2fr_3fr]" aria-labelledby="faq-h">
          <h2 id="faq-h" className="title">用之前想知道的事</h2>
          <div>
            {FACTS.map(([q, a]) => (
              <details key={q} className="group border-t-2 border-ink">
                <summary className="flex min-h-16 items-center gap-4 py-3 text-lg font-bold [&::-webkit-details-marker]:hidden">
                  <span className="flex-1">{q}</span>
                  <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45">＋</span>
                </summary>
                <p className="max-w-[36em] pb-6">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
      </main>
      <PublicFooter />
    </>
  );
}
