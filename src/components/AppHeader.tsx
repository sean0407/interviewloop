import Link from "next/link";
import { BrandMark } from "./Brand";
import { T } from "@/copy/zh";

export function AppHeader({ email, isAdmin, planName }: { email: string; isAdmin: boolean; planName: string }) {
  return (
    <header className="border-b border-rule bg-paper/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-3">
        <BrandMark href="/app" />
        <nav className="flex flex-wrap items-center gap-4 text-sm text-ink-2" aria-label="主要選單">
          <Link href="/app" className="hover:text-ink">{T.nav.jobs}</Link>
          <Link href="/app/history" className="hover:text-ink">{T.nav.history}</Link>
          <Link href="/app/settings" className="hover:text-ink">{T.nav.settings}</Link>
          <Link href="/pricing" className="hover:text-ink">{T.nav.pricing}</Link>
          <Link href="/download" className="hover:text-ink">{T.nav.download}</Link>
          {isAdmin && (
            <Link href="/admin" className="font-semibold text-brass hover:text-ink">
              {T.nav.admin}
            </Link>
          )}
          <span className="tag text-pine" title={email}>{planName}</span>
          <form action="/auth/logout" method="post">
            <button className="text-muted hover:text-ink">{T.nav.logout}</button>
          </form>
        </nav>
      </div>
    </header>
  );
}
