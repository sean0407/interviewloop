import { BrandMark } from "./Brand";

/** 登入、邀請碼、回到 Mac 版：畫面上只有一件事要做 */
export function Gate({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <main id="main" className="flex min-h-dvh flex-col px-5 py-3 sm:px-10">
      <BrandMark />
      <div className="m-auto w-full max-w-md py-10" data-testid={testId}>
        <h1 className="title">{title}</h1>
        {children}
      </div>
    </main>
  );
}
