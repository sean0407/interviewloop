import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicFooter, PublicHeader } from "@/components/Brand";
import { BRAND } from "@/config/brand";
import { GUIDES, guide } from "@/content/guides";
import { publicPage, siteUrl } from "@/lib/site";

export const dynamicParams = false;
export const generateStaticParams = () => GUIDES.map((g) => ({ slug: g.slug }));

export async function generateMetadata(props: PageProps<"/guide/[slug]">): Promise<Metadata> {
  const g = guide((await props.params).slug);
  return g ? publicPage(`/guide/${g.slug}`, g.title, g.description, g.slug) : {};
}

export default async function GuidePage(props: PageProps<"/guide/[slug]">) {
  const g = guide((await props.params).slug);
  if (!g) notFound();
  const url = `${siteUrl()}/guide/${g.slug}`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: g.title,
    description: g.description,
    dateModified: g.updated,
    inLanguage: "zh-Hant-TW",
    mainEntityOfPage: url,
    image: `${siteUrl()}/og/${g.slug}.png`,
    author: { "@type": "Organization", name: BRAND.name, url: siteUrl() },
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <PublicHeader />
      <main id="main" className="page" data-testid="guide-page">
        <article>
          <h1 className="title max-w-4xl">
            {g.title.split(/(?<=：)/).map((t) => (
              <span key={t} className="inline-block">{t}</span>
            ))}
          </h1>
          <p className="mt-5 max-w-[36em] text-lg leading-9 sm:text-xl">{g.answer}</p>
          {g.items.map((s) => (
            <section key={s.heading} className="mt-12 grid gap-x-12 gap-y-4 lg:grid-cols-[1fr_2.4fr]">
              <div>
                <h2 className="display text-2xl">{s.heading}</h2>
                {s.intro && <p className="mt-1 text-muted">{s.intro}</p>}
              </div>
              <div>
                {s.list.map((x, i) => (
                  <details key={x.q} className="group rule" open={i === 0}>
                    <summary className="flex min-h-16 items-center gap-4 py-3">
                      <h3 className="min-w-0 flex-1 text-lg font-bold">{x.q}</h3>
                      <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45">＋</span>
                    </summary>
                    <div className="max-w-[38em] pb-6 leading-8 [&_a]:underline [&_a]:underline-offset-4">{x.a}</div>
                  </details>
                ))}
              </div>
            </section>
          ))}
        </article>
        <div className="mt-14 bg-hi p-6 sm:p-10">
          <p className="display text-2xl">把這些題目換成你的職缺</p>
          <div className="mt-2 max-w-[38em]">{g.more ?? <p>貼上履歷和職缺描述，{BRAND.name} 會整理出題目和答案草稿。目前免費，需要邀請碼。</p>}</div>
          <Link href="/#try" className="btn mt-5">先試一題</Link>
        </div>
        <nav className="mt-14" aria-label="其他教學">
          {GUIDES.filter((x) => x.slug !== g.slug).map((x) => (
            <Link key={x.slug} href={`/guide/${x.slug}`} className="line font-bold">
              {x.title}
            </Link>
          ))}
        </nav>
        <p className="mt-8 text-sm text-muted">
          {BRAND.name} 整理，{g.updated.replaceAll("-", "/")} 更新
        </p>
      </main>
      <PublicFooter />
    </>
  );
}
