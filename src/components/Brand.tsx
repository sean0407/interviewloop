import Link from "next/link";
import { BRAND } from "@/config/brand";

export function BrandMark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="group inline-flex items-baseline gap-2" aria-label={`${BRAND.name} 首頁`}>
      <span className="grid h-7 w-7 place-items-center rounded-[3px] bg-ink text-[0.8rem] font-bold text-chalk serif" aria-hidden>
        IL
      </span>
      <span className="serif whitespace-nowrap text-lg font-bold tracking-wide text-ink">{BRAND.name}</span>
    </Link>
  );
}

export function PublicHeader() {
  return (
    <header className="mx-auto flex w-full max-w-6xl items-center flex-wrap justify-between gap-x-4 gap-y-2 px-6 py-5">
      <BrandMark />
      <nav className="flex items-center gap-4 whitespace-nowrap text-sm text-ink-2 sm:gap-5">
        <Link href="/pricing" className="hover:text-ink">方案</Link>
        <Link href="/download" className="hover:text-ink">Mac 版</Link>
        <Link href="/login" className="btn btn-primary text-sm">登入</Link>
      </nav>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="mx-auto mt-24 flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 border-t border-rule px-6 py-8 text-sm text-muted">
      <span>© {new Date().getFullYear()} {BRAND.name}（暫名）</span>
      <span className="flex gap-5">
        <Link href="/terms" className="hover:text-ink">服務條款</Link>
        <Link href="/privacy" className="hover:text-ink">隱私權政策</Link>
        <Link href="/download" className="hover:text-ink">下載 Mac 版</Link>
      </span>
    </footer>
  );
}
