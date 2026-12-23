import Link from "next/link";
import { BRAND } from "@/config/brand";

export function BrandMark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} translate="no" className="display inline-flex min-h-11 items-center whitespace-nowrap text-lg sm:text-xl">
      {BRAND.name}
    </Link>
  );
}

export function PublicHeader({ night = false }: { night?: boolean }) {
  return (
    <header className={night ? "night" : ""}>
      <div className="gutter mx-auto flex w-full max-w-[84rem] items-center justify-between gap-4 py-3">
        <BrandMark />
        <nav className="flex items-center gap-4 whitespace-nowrap sm:gap-6" aria-label="主要選單">
          <Link href="/guide" className="inline-flex min-h-11 items-center px-1 font-medium">面試教學</Link>
          <Link href="/login" className="inline-flex min-h-11 items-center px-1 font-medium">登入</Link>
        </nav>
      </div>
    </header>
  );
}

const LINKS: [string, string][] = [
  ["/guide", "面試教學"],
  ["/pricing", "免費使用"],
  ["/download", "Mac 版"],
  ["/terms", "服務條款"],
  ["/privacy", "隱私權政策"],
];

export function PublicFooter() {
  return (
    <footer className="gutter mx-auto mt-20 w-full max-w-[84rem] pb-10">
      <div className="rule flex flex-wrap items-center justify-between gap-x-8 gap-y-2 pt-5">
        <nav className="flex flex-wrap gap-x-6" aria-label="頁尾">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className="inline-flex min-h-11 items-center">
              {label}
            </Link>
          ))}
        </nav>
        <p className="text-sm text-muted">
          © {new Date().getFullYear()} {BRAND.name}（暫名）
        </p>
      </div>
    </footer>
  );
}
