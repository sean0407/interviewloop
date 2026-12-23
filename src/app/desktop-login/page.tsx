// Mac 版登入交接：使用者在系統瀏覽器登入後，到這一頁取得一次性代碼，經 interviewloop:// 交回程式。
import { requireProfile } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { createHandoff } from "@/server/handoff";
import { HANDOFF_STATE_RE } from "@/server/tokens";
import { Gate } from "@/components/Gate";

export const metadata = { title: "回到 Mac 版" };
export const dynamic = "force-dynamic";

export default async function DesktopLoginPage(props: PageProps<"/desktop-login">) {
  const sp = await props.searchParams;
  const state = typeof sp.state === "string" ? sp.state : "";
  const self = `/desktop-login${state ? `?state=${encodeURIComponent(state)}` : ""}`;
  const { user } = await requireProfile(self);
  if (!HANDOFF_STATE_RE.test(state)) {
    // 只接受 Mac 版自己打開的登入頁（網址帶有程式產生的 state）
    return (
      <Gate title="請從 Mac 版開始登入" testId="handoff-missing-state">
        <p className="mt-3 text-lg">打開 InterviewLoop，按「在瀏覽器中登入」。</p>
      </Gate>
    );
  }
  const code = await createHandoff(adminClient(), user.id, state);
  const href = `interviewloop://auth?code=${code}`;
  return (
    <Gate title="登入好了">
      <a href={href} className="btn btn-hi mt-6 w-full" data-testid="handoff-link">
        回到 InterviewLoop
      </a>
      <p className="mt-4">瀏覽器詢問時選「打開」。連結 2 分鐘內有效，沒反應就重新整理這一頁。</p>
    </Gate>
  );
}
