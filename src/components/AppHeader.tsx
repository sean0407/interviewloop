"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { BrandMark } from "./Brand";
import { T } from "@/copy/zh";

export function AppHeader({ isAdmin }: { isAdmin: boolean }) {
  const path = usePathname();
  const items: { href: string; label: string; on: boolean }[] = [
    { href: "/app", label: T.nav.jobs, on: path === "/app" || path.startsWith("/app/jobs") },
    { href: "/app/history", label: T.nav.history, on: path.startsWith("/app/history") || path.startsWith("/app/sessions") },
    { href: "/app/settings", label: T.nav.settings, on: path.startsWith("/app/settings") },
    ...(isAdmin ? [{ href: "/admin", label: T.nav.admin, on: path.startsWith("/admin") }] : []),
  ];
  return (
    <header className="print:hidden">
      <div className="gutter mx-auto flex w-full max-w-[84rem] flex-wrap items-center justify-between gap-x-4 py-3">
        <BrandMark href="/app" />
        <nav className="-mr-1 flex items-center gap-2 whitespace-nowrap sm:gap-5" aria-label="主要選單">
          {items.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              aria-current={i.on ? "page" : undefined}
              className={`inline-flex min-h-11 items-center px-1 ${i.on ? "font-bold shadow-[inset_0_-3px_var(--color-ink)]" : "font-medium"}`}
            >
              <NavText>{i.label}</NavText>
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}

/** 換頁還沒完成時把文字調淡，讓人知道有按到 */
function NavText({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={`transition-opacity ${pending ? "opacity-50" : ""}`}>{children}</span>;
}
