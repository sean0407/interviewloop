// Mac 版登入交接：使用者在系統瀏覽器登入後，到這一頁取得一次性代碼，經 interviewloop:// 交回程式。
import { requireProfile } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { createHandoff } from "@/server/handoff";
import { HANDOFF_STATE_RE } from "@/server/tokens";
import { BrandMark } from "@/components/Brand";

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
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-16">
        <BrandMark />
        <div className="panel mt-8 p-8" data-testid="handoff-missing-state">
          <h1 className="serif text-2xl font-bold">請從 Mac 版開始登入</h1>
          <p className="mt-2 text-ink-2">打開 InterviewLoop Mac 版，按「用瀏覽器登入」，程式會自動打開這一頁。</p>
        </div>
      </main>
    );
  }
  const code = await createHandoff(adminClient(), user.id, state);
  const href = `interviewloop://auth?code=${code}`;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-16">
      <BrandMark />
      <div className="panel mt-8 p-8">
        <p className="folio">Mac app</p>
        <h1 className="serif mt-2 text-2xl font-bold">已登入，回到 Mac 版</h1>
        <p className="mt-2 text-ink-2">按下按鈕，瀏覽器會詢問是否打開 InterviewLoop，請選「打開」。這個連結 2 分鐘內有效、只能用一次。</p>
        <a href={href} className="btn btn-brass mt-6 w-full" data-testid="handoff-link">
          回到 InterviewLoop
        </a>
        <p className="mt-4 text-sm text-muted">沒有反應？確認已安裝並開過一次 Mac 版，再重新整理這一頁。</p>
      </div>
    </main>
  );
}
