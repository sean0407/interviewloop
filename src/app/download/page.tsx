import { BRAND } from "@/config/brand";
import { PublicFooter, PublicHeader } from "@/components/Brand";

export const metadata = { title: "下載 Mac 版" };

export default function DownloadPage() {
  const url = process.env.NEXT_PUBLIC_MAC_DOWNLOAD_URL || "";
  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-3xl px-6 py-14" data-testid="download-page">
        <p className="folio">Mac app</p>
        <h1 className="serif mt-2 text-4xl font-bold">{BRAND.name} Mac 版</h1>
        <p className="mt-4 text-lg leading-8 text-ink-2">
          面試用桌面版會議軟體（Zoom、Teams、Google Meet 桌面 App）時，Mac 版可以直接擷取電腦播放的聲音，並和你的麥克風分開處理。功能與網頁版相同，用同一個帳號登入。
        </p>
        <dl className="mt-8 grid gap-4 sm:grid-cols-3">
          <div className="panel p-4">
            <dt className="text-sm text-muted">最低系統版本</dt>
            <dd className="serif mt-1 text-xl font-bold" data-testid="min-macos">{BRAND.macMinVersionName}</dd>
          </div>
          <div className="panel p-4">
            <dt className="text-sm text-muted">處理器</dt>
            <dd className="serif mt-1 text-xl font-bold">Apple 晶片（M 系列）</dd>
          </div>
          <div className="panel p-4">
            <dt className="text-sm text-muted">簽章</dt>
            <dd className="serif mt-1 text-xl font-bold">未簽章（測試版）</dd>
          </div>
        </dl>
        <div className="mt-8">
          {url ? (
            <a href={url} className="btn btn-brass" data-testid="mac-download">下載 .dmg 安裝檔</a>
          ) : (
            <p className="rounded border border-brass/40 bg-brass/5 p-4 text-sm" data-testid="mac-download-pending">
              安裝檔目前只在內部測試，尚未公開下載。
            </p>
          )}
        </div>

        <section className="mt-12" aria-labelledby="open-h">
          <h2 id="open-h" className="serif text-2xl font-bold">第一次打開（未簽章的程式）</h2>
          <p className="mt-2 text-ink-2">這個測試版沒有經過 Apple 簽章與公證，macOS 第一次打開時會擋下來。照下面的步驟打開一次，之後就能正常使用。</p>
          <ol className="mt-4 list-decimal space-y-3 pl-6 leading-7" data-testid="unsigned-guide">
            <li>打開下載的 .dmg，把 {BRAND.name} 拖到「應用程式」資料夾。</li>
            <li>在「應用程式」資料夾找到 {BRAND.name}，<b>按住 Control 鍵點一下</b>（或按右鍵），選「打開」，在跳出的視窗再按一次「打開」。</li>
            <li>
              如果只看到「無法打開」、沒有「打開」按鈕（macOS 15 以後常見）：打開「系統設定 → 隱私權與安全性」，往下捲到「安全性」，找到「已阻擋 {BRAND.name}」，按「強制打開」，輸入你的電腦密碼確認。
            </li>
            <li>之後就能像一般程式一樣從「應用程式」或 Launchpad 打開。</li>
          </ol>
        </section>

        <section className="mt-12" aria-labelledby="perm-h">
          <h2 id="perm-h" className="serif text-2xl font-bold">需要的系統權限</h2>
          <p className="mt-2 text-ink-2">權限由你在 macOS 的視窗或「系統設定」裡自己決定，程式不會、也無法自行開啟。</p>
          <ul className="mt-4 space-y-3 leading-7">
            <li>
              <b>麥克風</b>：把你自己說的話轉成文字。第一次做設備測試時 macOS 會詢問，按「允許」。
            </li>
            <li>
              <b>螢幕與系統錄音</b>：用來擷取電腦播放的聲音（面試官的聲音）。macOS 把「系統聲音」歸在這個權限底下；本程式<b>只使用聲音</b>，畫面不處理、不傳送、不保存。到「系統設定 → 隱私權與安全性 → 螢幕與系統錄音」打開 {BRAND.name}，然後重新開啟程式。
            </li>
          </ul>
          <p className="mt-4 text-sm text-muted">對方的聲音只用來即時轉成文字，不會被保存。</p>
        </section>

        <section className="mt-12" aria-labelledby="visible-h">
          <h2 id="visible-h" className="serif text-2xl font-bold">提示視窗是一般視窗</h2>
          <p className="mt-2 leading-7 text-ink-2">
            {BRAND.name} 的視窗和其他程式一樣，會出現在螢幕分享、錄影與監考軟體的畫面中。我們不提供任何隱藏視窗的功能。是否可以在面試中使用輔助工具，請自行確認對方的規定；有監考或明文禁止的場合不得使用。
          </p>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
