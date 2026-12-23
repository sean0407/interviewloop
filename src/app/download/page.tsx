import { BRAND } from "@/config/brand";
import { PublicFooter, PublicHeader } from "@/components/Brand";

export const metadata = { title: "下載 Mac 版" };

export default function DownloadPage() {
  const url = process.env.NEXT_PUBLIC_MAC_DOWNLOAD_URL || "";
  return (
    <>
      <PublicHeader />
      <main id="main" className="page" data-testid="download-page">
        <h1 className="title">Mac 版直接收會議軟體的聲音</h1>
        <p className="mt-3 max-w-2xl text-lg">用 Zoom、Teams 桌面版面試時才需要。在瀏覽器裡開會議，用網頁版就好。</p>
        <div className="mt-6">
          {url ? (
            <a href={url} className="btn btn-hi" data-testid="mac-download">下載 Mac 版</a>
          ) : (
            <p className="note max-w-2xl font-bold" data-testid="mac-download-pending">還在內部測試，尚未公開下載。</p>
          )}
        </div>
        <p className="mt-4 text-muted">
          需要 <span data-testid="min-macos">{BRAND.macMinVersionName}</span> 以上、Apple 晶片。測試版沒有 Apple 簽章。
        </p>

        <div className="mt-12 max-w-3xl">
          <Fold title="第一次打開被擋下來" open>
            <ol className="list-decimal space-y-2 pl-6" data-testid="unsigned-guide">
              <li>把 {BRAND.name} 拖到「應用程式」。</li>
              <li><b>按住 Control 鍵點一下</b>圖示，選「打開」，再按一次「打開」。</li>
              <li>沒有「打開」可以按時：到「系統設定」的「隱私權與安全性」，往下找到 {BRAND.name}，按「強制打開」。</li>
            </ol>
          </Fold>
          <Fold title="要允許哪些權限">
            <p><b>麥克風</b>：把你說的話轉成文字。</p>
            <p className="mt-2"><b>螢幕與系統錄音</b>：收面試官的聲音。macOS 把系統聲音歸在這個權限；本程式<b>只使用聲音</b>，不處理也不保存畫面。允許後要重新開啟程式。</p>
          </Fold>
          <Fold title="分享螢幕時對方看得到嗎">
            <p>看得到。{BRAND.name} 是一般視窗，會出現在螢幕分享、錄影與監考軟體裡，我們不提供隱藏功能。有監考或明文禁止的場合不得使用。</p>
          </Fold>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}

function Fold({ title, open, children }: { title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="group rule" open={open}>
      <summary className="flex min-h-16 items-center gap-4 text-lg font-bold">
        <span className="flex-1">{title}</span>
        <span aria-hidden className="display text-2xl transition-transform group-open:rotate-45">＋</span>
      </summary>
      <div className="pb-6 leading-8">{children}</div>
    </details>
  );
}
