"use client";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useDesktop } from "@/lib/desktop";

export function GoogleButton({ next }: { next: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const desktop = useDesktop();
  if (desktop)
    return (
      <div data-testid="desktop-login">
        <button type="button" className="btn btn-primary w-full" onClick={() => void desktop.openLogin()}>
          在瀏覽器中登入
        </button>
        <p className="mt-3 text-sm text-muted">會打開你的預設瀏覽器。登入完成後按「回到 InterviewLoop」，就會自動回到這個程式。</p>
      </div>
    );
  async function go() {
    setBusy(true);
    setErr(null);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    if (error) {
      setErr(/provider is not enabled|Unsupported provider/i.test(error.message) ? "Google 登入尚未設定（設定方式見 docs/SETUP-KEYS.md）。" : `無法開始 Google 登入：${error.message}`);
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" onClick={go} disabled={busy} className="btn btn-primary w-full" data-testid="google-login">
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        {busy ? "前往 Google…" : "使用 Google 登入"}
      </button>
      {err && (
        <p role="alert" className="mt-3 text-sm text-rust">
          {err}
        </p>
      )}
    </>
  );
}
