import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/Brand";
import { GUIDES } from "@/content/guides";
import { publicPage } from "@/lib/site";

export const metadata = publicPage("/guide", "面試教學", "後端工程師常見問題、英文面試、一個人練習模擬面試、面試能不能用 AI 和錄音。每篇第一段就給答案。", "guide");

export default function GuideIndex() {
  return (
    <>
      <PublicHeader />
      <main id="main" className="page" data-testid="guide-index">
        <h1 className="title">面試教學</h1>
        <ul className="mt-8">
          {GUIDES.map((g) => (
            <li key={g.slug}>
              <Link href={`/guide/${g.slug}`} className="line py-6">
                <span>
                  <span className="display block text-xl sm:text-2xl">{g.title}</span>
                  <span className="mt-1 block max-w-[44em]">{g.description}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
      <PublicFooter />
    </>
  );
}
