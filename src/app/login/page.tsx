import { Gate } from "@/components/Gate";
import { env } from "@/lib/env";
import { GoogleButton } from "./GoogleButton";
import { safeNext } from "@/lib/safe-next";

// 網址只帶代碼，文字寫在這裡：別人做的連結不能讓登入頁顯示任意內容
const ERRORS: Record<string, string> = {
  cancelled: "登入沒有完成，請再試一次。",
  too_many: "試太多次了，請稍後再試。",
  link_invalid: "登入連結無效，請重新登入。",
  link_used: "登入連結已使用或已過期，請在瀏覽器重新登入一次。",
  failed: "登入沒有成功，請再試一次。",
};

export const metadata = { title: "登入" };

export default async function LoginPage(props: PageProps<"/login">) {
  const sp = await props.searchParams;
  const next = safeNext(sp.next);
  const error = typeof sp.error === "string" ? (Object.hasOwn(ERRORS, sp.error) ? ERRORS[sp.error] : ERRORS.failed) : null;
  const testLogin = env.testLoginEnabled();
  return (
    <Gate title="登入">
      <p className="mt-3 text-lg">第一次登入，請先準備好邀請碼。</p>
      {error && (
        <p role="alert" className="note note-bad mt-5">
          {error}
        </p>
      )}
      <div className="mt-8">
        <GoogleButton next={next} />
      </div>
      {testLogin && (
        <form action="/api/dev/login" method="post" className="mt-10 border-t-2 border-dashed border-rule pt-6" data-testid="test-login">
          <label className="label" htmlFor="email">測試登入（只在開發環境出現）</label>
          <input id="email" name="email" type="email" required defaultValue="tester@example.test" className="field" />
          <input type="hidden" name="next" value={next} />
          <button className="btn btn-line mt-3 w-full" type="submit">
            以測試帳號登入
          </button>
        </form>
      )}
    </Gate>
  );
}
