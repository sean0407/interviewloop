"use client";
// 手機第二螢幕：產生一次性配對碼與 QR code。手機不需要登入，配對碼 5 分鐘內有效、用過即失效。
import { useEffect, useState, useSyncExternalStore } from "react";
import QRCode from "qrcode";

export function PhonePanel({ sessionId }: { sessionId: string }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const origin = useSyncExternalStore(
    noop,
    () => process.env.NEXT_PUBLIC_PUBLIC_ORIGIN || location.origin,
    () => "",
  );

  useEffect(() => {
    if (!code) return;
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(code.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [code]);

  async function create() {
    setErr(null);
    const r = await fetch(`/api/sessions/${sessionId}/pair`, { method: "POST" });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return setErr(b.error ?? "沒有產生成功，請再按一次。");
    setLeft(Math.floor((new Date(b.expiresAt).getTime() - Date.now()) / 1000));
    setCode(b);
    setQr(await QRCode.toDataURL(`${origin}/m?c=${b.code}`, { margin: 1, width: 440, color: { dark: "#0b0b0b", light: "#ffffff" } }));
  }

  const isLocal = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])/.test(origin);
  const alive = code && left > 0;
  return (
    <div data-testid="phone-panel">
      <h2 className="title">接上手機</h2>
      {isLocal && <p className="note mt-4">你用 localhost 開啟，手機連不到。請改用這台電腦的區網網址再開一次。</p>}
      {alive ? (
        <div className="mt-6 flex flex-wrap items-center gap-8">
          {/* eslint-disable-next-line @next/next/no-img-element -- QR code 是 data URL，不需要圖片最佳化 */}
          {qr && <img src={qr} alt="手機配對 QR code" width={220} height={220} />}
          <div>
            <p className="text-lg">用手機相機掃描</p>
            <p className="mt-4 text-dim">或在手機打開 {origin}/m，輸入</p>
            <p className="display text-5xl tabular-nums tracking-widest" data-testid="pair-code">
              {code.code}
            </p>
            <p className="mt-2 tabular-nums text-dim">{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`} 後失效</p>
          </div>
        </div>
      ) : (
        <button className="btn btn-hi mt-6" onClick={create} data-testid="create-pair">
          {code ? "過期了，再產生一次" : "產生配對碼"}
        </button>
      )}
      {err && <p className="mt-3 text-bad" role="alert">{err}</p>}
    </div>
  );
}

function noop() {
  return () => {};
}
