"use client";
// 從底部滑出的面板。用瀏覽器內建的 dialog：焦點會留在面板裡，按 Esc 或點外面可以關閉。
import { useEffect, useRef } from "react";

export function Sheet({ open, onClose, label, children, testId, closeText = "關閉", focusClose = false }: { open: boolean; onClose: () => void; label: string; children: React.ReactNode; testId?: string; closeText?: string; focusClose?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      if (focusClose) close.current?.focus(); // 會刪東西的面板：連按兩次 Enter 不會直接執行
    }
    if (!open && d.open) d.close();
  }, [open, focusClose]);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={label}
      data-testid={testId}
      onClose={(e) => {
        // 面板裡的確認面板關閉時，事件會傳上來，不能連外層一起關
        if (e.target === ref.current) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {children}
      <button ref={close} type="button" className="btn btn-line mt-3 w-full" onClick={onClose}>
        {closeText}
      </button>
    </dialog>
  );
}
