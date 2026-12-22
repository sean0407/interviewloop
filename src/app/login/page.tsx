import { BrandMark } from "@/components/Brand";
import { env } from "@/lib/env";
import { GoogleButton } from "./GoogleButton";
import { safeNext } from "@/lib/safe-next";

export const metadata = { title: "登入" };

export default async function LoginPage(props: PageProps<"/login">) {
  const sp = await props.searchParams;
  const next = safeNext(sp.next);
  const error = typeof sp.error === "string" ? sp.error : null;
  const testLogin = env.testLoginEnabled();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-16">
      <BrandMark />
      <div className="panel mt-8 p-8">
        <p className="folio">Sign in</p>
        <h1 className="serif mt-2 text-2xl font-bold">登入</h1>
        <p className="mt-2 text-ink-2">使用 Google 帳號登入。第一次登入需要輸入邀請碼。</p>
        {error && (
          <p role="alert" className="mt-4 rounded border border-rust/40 bg-rust/5 p-3 text-sm text-rust">
            {error}
          </p>
        )}
        <div className="mt-6">
          <GoogleButton next={next} />
        </div>
        {testLogin && (
          <form action="/api/dev/login" method="post" className="mt-8 border-t border-dashed border-rule pt-6" data-testid="test-login">
            <p className="tag mb-3 text-brass">只在開發環境出現</p>
            <label className="label" htmlFor="email">測試登入（虛構信箱）</label>
            <input id="email" name="email" type="email" required defaultValue="tester@example.test" className="field" />
            <input type="hidden" name="next" value={next} />
            <button className="btn btn-ghost mt-3 w-full" type="submit">
              以測試帳號登入
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
