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

  if (!token && !ended)
    return (
      <main className="night min-h-dvh px-6 py-12">
        <p className="serif text-xl font-bold text-[#fffaf0]">{BRAND.name}</p>
        <h1 className="serif mt-8 text-3xl font-bold text-[#fffaf0]">手機第二螢幕</h1>
        <p className="mt-3 text-[#a9b1bd]">輸入電腦上顯示的 6 位數配對碼。不需要登入。</p>
        <form
          className="mt-8 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void claim(code);
          }}
        >
          <input
            className="field text-center font-mono text-3xl tracking-[0.4em]"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            aria-label="配對碼"
            data-testid="phone-code"
          />
          <button className="btn btn-brass w-full" disabled={code.length !== 6 || busy}>
            {busy ? "配對中…" : "配對"}
          </button>
        </form>
        {err && (
          <p className="mt-4 text-rust" role="alert" data-testid="phone-error">
            {err}
          </p>
        )}
      </main>
    );

  return (
    <main className="night min-h-dvh px-5 pb-16 pt-4" data-testid="phone-viewer">
      <div className="flex items-center justify-between text-xs text-[#8b95a5]">
        <span className="serif text-base font-bold text-[#fffaf0]">{BRAND.name}</span>
        <span data-testid="phone-conn" data-state={conn}>
          {ended ? "面試已結束" : conn === "open" ? "已連線" : conn === "reconnecting" ? "重新連線中…" : "連線中…"}
        </span>
      </div>
      {ended && <p className="mt-6 rounded border border-night-3 p-4 text-[#e9e4d8]">這場面試協助已結束，可以關閉這個頁面。</p>}
      <div className="mt-6">
        {current ? <PromptCard key={current.id} card={current} mode="points" compact /> : !ended && <p className="py-20 text-center text-[#8b95a5]" data-testid="phone-standby">已配對，待命中。提示會和電腦同步出現在這裡。</p>}
      </div>
      {cards.length > 1 && (
        <ol className="mt-10 space-y-2 border-t border-night-3 pt-4 text-sm">
          {[...cards].reverse().map((c) => (
            <li key={c.id}>
              <button className={`text-left ${c.id === currentId ? "text-[#fffaf0]" : "text-[#8b95a5]"}`} onClick={() => setCurrentId(c.id)}>
                <span className={`src-${c.source} mr-2`}>●</span>
                {c.question}
              </button>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}

function noop() {
  return () => {};
}
