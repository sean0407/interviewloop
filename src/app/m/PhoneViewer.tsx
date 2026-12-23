"use client";
// 手機第二螢幕：不需要登入。用一次性配對碼換到觀看權杖，只能看這一場的提示卡。
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BRAND } from "@/config/brand";
import { RealtimeClient, type ConnState } from "@/lib/realtime-client";
import { PromptCard } from "@/components/PromptCard";
import type { Card } from "@/core/live/engine";

const KEY = "il-viewer";

export function PhoneViewer({ initialCode }: { initialCode: string }) {
  const [code, setCode] = useState(initialCode);
  const [claimedToken, setToken] = useState<string | null>(null);
  const [dropped, setDropped] = useState(false);
  const saved = useSyncExternalStore(
    noop,
    () => sessionStorage.getItem(KEY),
    () => null,
  );
  // 重新整理時沿用已換到的權杖（配對碼本身已失效）
  const token = claimedToken ?? (!initialCode && !dropped ? saved : null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [conn, setConn] = useState<ConnState>("connecting");
  const [cards, setCards] = useState<Card[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const claimed = useRef(false);

  useEffect(() => {
    if (initialCode.length === 6 && !claimed.current) {
      claimed.current = true;
      void claim(initialCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function claim(c: string) {
    setErr(null);
    setBusy(true);
    const r = await fetch("/api/pair/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c }) });
    const b = await r.json().catch(() => ({}));
    setBusy(false);
    history.replaceState(null, "", "/m");
    if (!r.ok) return setErr(b.error ?? "配對失敗");
    sessionStorage.setItem(KEY, b.viewerToken);
    setToken(b.viewerToken);
  }

  useEffect(() => {
    if (!token) return;
    // 只有新的提示卡才切換畫面；舊卡逐句更新時不搶走畫面
    let newest = 0;
    const showNewest = (c: Card | undefined) => {
      if (!c || c.seq <= newest) return;
      newest = c.seq;
      setCurrentId(c.id);
    };
    const client = new RealtimeClient({
      hello: async () => ({ role: "viewer", viewerToken: token }),
      onState: (s) => setConn(s),
      onMessage: (m) => {
        if (m.type === "ready") {
          const cs = (m.cards as Card[]) ?? [];
          setCards(cs);
          showNewest(cs[cs.length - 1]);
          newest = cs[cs.length - 1]?.seq ?? 0; // 伺服器重啟後編號可能退回，以伺服器為準
        } else if (m.type === "card") {
          const c = m.card as Card;
          setCards((prev) => {
            const i = prev.findIndex((x) => x.id === c.id);
            if (i < 0) return [...prev, c].sort((a, b) => a.seq - b.seq);
            const n = prev.slice();
            n[i] = c;
            return n;
          });
          showNewest(c);
        } else if (m.type === "ended") {
          setEnded(true);
          sessionStorage.removeItem(KEY);
        } else if (m.type === "auth_failed") {
          setErr("配對已失效，請在電腦上重新產生配對碼。");
          sessionStorage.removeItem(KEY);
          setToken(null);
          setDropped(true);
        }
      },
    });
    client.connect();
    return () => client.close();
  }, [token]);

  const current = cards.find((c) => c.id === currentId) ?? null;

  // 換題時從大字看起。要用大括號：新版 Chrome 的 scrollTo 會回傳 Promise，直接回傳會被當成清理函式而出錯
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [currentId]);

  if (!token && !ended)
    return (
      <main id="main" className="night grid min-h-dvh content-center px-6 py-12">
        <div className="mx-auto w-full max-w-sm">
          <h1 className="title">輸入配對碼</h1>
          <form
            className="mt-6 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void claim(code);
            }}
          >
            <input
              className="field text-center text-4xl font-bold tabular-nums tracking-[0.3em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              aria-label="配對碼"
              aria-invalid={err ? true : undefined}
              data-testid="phone-code"
            />
            <button className="btn btn-hi w-full" disabled={code.length !== 6 || busy} aria-busy={busy}>
              {busy ? "配對中…" : "配對"}
            </button>
          </form>
          {err ? (
            <p className="mt-4 text-bad" role="alert" data-testid="phone-error">
              {err}
            </p>
          ) : (
            <p className="mt-4 text-dim">電腦的面試畫面，按「更多」裡的「接上手機」就會看到。</p>
          )}
        </div>
      </main>
    );

  return (
    <main id="main" className="night flex min-h-dvh flex-col px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-3" data-testid="phone-viewer">
      <h1 className="sr-only">{BRAND.name} 手機畫面</h1>
      <p className="text-dim" role="status" data-testid="phone-conn" data-state={conn}>
        {ended ? "已結束" : conn === "open" ? "和電腦同步中" : conn === "reconnecting" ? "重新連線中…" : "連線中…"}
      </p>
      {ended && <p className="cue mt-4" data-len="mid">這場面試結束了，可以關掉這一頁。</p>}
      <div className="mt-4 flex-1">
        {current ? (
          <PromptCard key={current.id} card={current} mode="points" />
        ) : (
          !ended && (
            <p className="cue" data-testid="phone-standby">
              等面試官問問題
            </p>
          )
        )}
      </div>
      {cards.length > 1 && (
        <details className="group rule mt-10">
          <summary className="flex min-h-14 items-center font-bold">前面問過的（{cards.length}）<span aria-hidden className="display ml-auto pl-4 text-2xl transition-transform group-open:rotate-45">＋</span></summary>
          <ol className="pb-4">
            {[...cards].reverse().map((c) => (
              <li key={c.id}>
                <button className={`flex min-h-11 w-full items-center py-1 text-left ${c.id === currentId ? "font-bold" : "text-dim"}`} aria-current={c.id === currentId ? "true" : undefined} onClick={() => setCurrentId(c.id)}>
                  <span className="line-clamp-2">{c.question}</span>
                </button>
              </li>
            ))}
          </ol>
        </details>
      )}
    </main>
  );
}

function noop() {
  return () => {};
}
