"use client";
// 登出時清掉這個分頁裡暫存的草稿，換人用同一台電腦時不會看到上一個人的內容
export function SignOut({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <form action="/auth/logout" method="post" className={className} onSubmit={() => sessionStorage.clear()}>
      {children}
    </form>
  );
}
