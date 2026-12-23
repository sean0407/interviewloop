import { LegalPage } from "@/components/LegalPage";
import { BRAND } from "@/config/brand";
import { T } from "@/copy/zh";
import { publicPage } from "@/lib/site";

export const metadata = publicPage("/terms", "服務條款", `${BRAND.name} 的服務條款：帳號與邀請碼、正式面試時的使用規範、可用時間與 AI 內容的限制。`);

export default function TermsPage() {
  return (
    <LegalPage title="服務條款" updated="2026 年 12 月 23 日（草稿）" testid="terms-page">
      <section>
        <h2>一、服務內容</h2>
        <p>{BRAND.name}（以下稱本服務）是協助求職者準備面試的工具：依你提供的履歷與職缺描述整理題目與答案、提供模擬面試與報告，並在你自行決定使用時，於面試當下提供提示。本服務目前為邀請制測試版，功能與可用時間可能調整。</p>
      </section>
      <section>
        <h2>二、帳號與邀請碼</h2>
        <ul>
          <li>需以有效的邀請碼建立帳號；一個人限用一個帳號，不得轉讓或共用。</li>
          <li>你應妥善保管登入方式，帳號下的使用行為由你負責。</li>
        </ul>
      </section>
      <section data-testid="terms-live-rules">
        <h2>三、正式面試時的使用規範</h2>
        <ul>
          {T.liveRules.items.map((r) => (
            <li key={r}>{r}</li>
          ))}
          <li>面試提示會把對方的聲音轉成文字，你應確認這麼做符合面試所在地的法律與對方的規定；必要時先取得對方同意。</li>
          <li>不得用本服務冒用他人身分、替他人應試，或提供不實的資歷。</li>
        </ul>
      </section>
      <section>
        <h2>四、可用時間與費用</h2>
        <ul>
          <li>測試期間不收取任何費用。</li>
          <li>可用時間與次數以伺服器紀錄為準。用完或服務整體的每月花費達上限時，將無法開始新的場次；進行中的場次會讓它跑完。</li>
          <li>有期限的方案到期後，自動回到免費方案。</li>
        </ul>
      </section>
      <section>
        <h2>五、AI 內容的限制</h2>
        <p>提示、答案、評分與報告由 AI 產生，可能有錯誤或不完整；本服務會盡量只使用你提供的真實經歷，但你仍須自行判斷與查證，並用自己的話回答。本服務不保證任何面試結果。</p>
      </section>
      <section>
        <h2>六、你的內容</h2>
        <p>你上傳的履歷、職缺描述、答案、逐字稿與錄音仍屬於你。本服務只為提供功能而處理這些內容，不用來訓練模型。你可以隨時刪除單場紀錄或整個職缺的所有資料。處理方式詳見隱私權政策。</p>
      </section>
      <section>
        <h2>七、服務變更與終止</h2>
        <p>測試期間服務可能中斷、變更或結束。違反本條款時，本服務得停止你的帳號。</p>
      </section>
      <section>
        <h2>八、準據法</h2>
        <p>本條款以中華民國法律為準據法。</p>
      </section>
    </LegalPage>
  );
}
