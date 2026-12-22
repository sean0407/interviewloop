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
    if (!r.ok) return setErr(b.error ?? "無法產生配對碼");
    setCode(b);
    setQr(await QRCode.toDataURL(`${origin}/m?c=${b.code}`, { margin: 1, width: 240, color: { dark: "#0d1117", light: "#fffaf0" } }));
  }

  const isLocal = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])/.test(origin);
  return (
    <div className="max-w-xl" data-testid="phone-panel">
      <p className="text-[#e9e4d8]">用手機掃描 QR code，或在手機打開 <b>{origin}/m</b> 輸入配對碼。手機不需要登入，提示卡會與電腦同步。</p>
      {isLocal && <p className="mt-2 text-sm text-src-draft">你目前用 localhost 開啟，手機連不到。請改用電腦的區網位址（例如 http://192.168.x.x:3100）開啟這一頁再產生配對碼。</p>}
      <button className="btn btn-brass mt-4" onClick={create} data-testid="create-pair">
        {code ? "重新產生配對碼" : "產生配對碼"}
      </button>
      {err && <p className="mt-3 text-rust" role="alert">{err}</p>}
      {code && (
        <div className="mt-6 flex flex-wrap items-center gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element -- QR code 是 data URL，不需要圖片最佳化 */}
          {qr && <img src={qr} alt="手機配對 QR code" width={200} height={200} className="rounded" />}
          <div>
            <p className="text-xs tracking-wider text-[#8b95a5]">配對碼</p>
            <p className="font-mono text-4xl font-bold tracking-[0.3em] text-[#fffaf0]" data-testid="pair-code">
              {code.code}
            </p>
            <p className="mt-2 text-sm text-[#a9b1bd]">{left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} 後失效・只能用一次` : "已過期，請重新產生"}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function noop() {
  return () => {};
}
