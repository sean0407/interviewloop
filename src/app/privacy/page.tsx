import { LegalPage } from "@/components/LegalPage";
import { BRAND } from "@/config/brand";
import { publicPage } from "@/lib/site";

export const metadata = publicPage("/privacy", "隱私權政策", `${BRAND.name} 收集哪些資料、面試官的聲音會不會保存、資料送往哪些服務，以及怎麼刪除。`);

const THIRD_PARTIES: { name: string; purpose: string; data: string }[] = [
  { name: "Supabase", purpose: "資料庫、登入與檔案儲存", data: "帳號、履歷檔、職缺資料、題目與答案、逐字稿、報告、你選擇保存的自己錄音" },
  { name: "Google", purpose: "以 Google 帳號登入", data: "電子郵件與基本帳號資訊" },
  { name: "Anthropic（Claude）", purpose: "解析履歷與職缺、產生題目與答案、面試提示、模擬面試官、報告、截圖讀題", data: "與該次請求有關的履歷、職缺、題目、逐字稿文字或你貼上的截圖" },
  { name: "語音辨識服務（OpenAI 或 Deepgram，每場使用其中一家）", purpose: "把聲音即時轉成文字", data: "面試中雙方的聲音串流（只即時處理，本服務不保存對方的聲音）" },
  { name: "Microsoft Azure 語音合成", purpose: "語音模擬面試的面試官聲音", data: "面試官要說的文字" },
  { name: "Cloudflare（網站與即時連線的主機）", purpose: "網站與即時連線的運作", data: "連線紀錄與傳輸中的資料" },
];

export default function PrivacyPage() {
  return (
    <LegalPage title="隱私權政策" updated="2026 年 12 月 23 日（草稿）" testid="privacy-page">
      <section>
        <h2>一、適用範圍與依據</h2>
        <p>本政策說明 {BRAND.name} 如何蒐集、處理與利用你的個人資料，依中華民國《個人資料保護法》辦理。</p>
      </section>
      <section>
        <h2>二、蒐集的資料與目的</h2>
        <ul>
          <li>帳號資料（電子郵件、名稱）：建立與管理帳號。</li>
          <li>你上傳或輸入的履歷、職缺描述、答案：產生題目、答案與提示。</li>
          <li>面試逐字稿、提示與報告：供你回看。</li>
          <li>使用量、延遲與費用紀錄：計算剩餘時間、控制服務成本、改善品質。</li>
          <li>連線來源 IP：只用於防止配對碼與登入代碼被大量猜測（計算短時間內的嘗試次數），一天內刪除。</li>
        </ul>
      </section>
      <section data-testid="privacy-audio">
        <h2>三、聲音與錄音</h2>
        <ul>
          <li>對方（面試官）的聲音只用於即時轉成文字，在任何情況下都不會被錄下或保存，只保存轉出的逐字稿。</li>
          <li>你自己的錄音預設不保存。你可以在帳號頁開啟「保存我自己的錄音」，開啟後只錄你自己的麥克風，且只在對方的聲音是從分頁、螢幕分享或系統聲音另外擷取的場次才錄；對方聲音來自麥克風類裝置或同處一室時，該場不錄。使用喇叭時，麥克風可能收到少量喇叭裡的聲音，建議戴耳機。</li>
          <li>保存的錄音在該場次結束滿 30 天後由系統自動刪除，刪除後無法復原；逐字稿與報告會保留，直到你自行刪除。</li>
          <li>你刪除場次或職缺時，逐字稿、提示、報告與錄音會一併刪除；只保留不含任何內容的用量紀錄（場次類型、開始時間、計費秒數與估算費用），用來計算剩餘時間與服務花費。</li>
        </ul>
      </section>
      <section data-testid="privacy-third-parties">
        <h2>四、資料會送往的第三方服務</h2>
        <p>為提供功能，下列服務會依其用途處理部分資料。這些服務可能位於中華民國境外。</p>
        <div className="overflow-x-auto">
          <table className="table-stack mt-3 w-full text-left">
            <thead>
              <tr className="border-b-2 border-ink">
                <th className="py-2 pr-4">服務</th>
                <th className="py-2 pr-4">用途</th>
                <th className="py-2">送出的資料</th>
              </tr>
            </thead>
            <tbody>
              {THIRD_PARTIES.map((t) => (
                <tr key={t.name} className="border-b border-rule align-top">
                  <td className="py-2 pr-4 font-semibold text-ink">{t.name}</td>
                  <td className="py-2 pr-4" data-label="用途：">{t.purpose}</td>
                  <td className="py-2" data-label="送出的資料：">{t.data}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3">本服務不會把你的內容用於訓練 AI 模型，也不會出售你的個人資料。</p>
      </section>
      <section>
        <h2>五、保存期間與刪除</h2>
        <ul>
          <li>你可以隨時刪除單場紀錄或整個職缺；刪除時一併刪除相關檔案（含錄音）。</li>
          <li>帳號刪除需求可聯絡管理者處理。</li>
        </ul>
      </section>
      <section>
        <h2>六、資料安全</h2>
        <p>資料在傳輸與儲存時皆加密；每位使用者只能存取自己的資料（資料庫層的列級安全性）；所有服務金鑰只放在伺服器端。</p>
      </section>
      <section>
        <h2>七、你的權利</h2>
        <p>依個資法第 3 條，你可以請求查詢、閱覽、製給複本、補充或更正、停止蒐集處理利用，以及刪除你的個人資料。</p>
      </section>
    </LegalPage>
  );
}
