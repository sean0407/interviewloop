import { BrandMark } from "./Brand";

/** 找不到頁面、發生錯誤：一句話加一個出口 */
export function Message({ title, children, testId }: { title: string; children: React.ReactNode; testId: string }) {
  return (
    <main id="main" className="night flex min-h-dvh flex-col" data-testid={testId}>
      <div className="gutter py-3">
        <BrandMark />
      </div>
      <div className="gutter my-auto py-10">
        <h1 className="hero">{title}</h1>
        <div className="mt-6 flex flex-wrap gap-3">{children}</div>
      </div>
    </main>
  );
}
