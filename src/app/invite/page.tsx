import { redirect } from "next/navigation";
import { BrandMark } from "@/components/Brand";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadSettings } from "@/server/plans";
import { InviteForm } from "./InviteForm";
import { safeNext } from "@/lib/safe-next";

export const metadata = { title: "輸入邀請碼" };

export default async function InvitePage(props: PageProps<"/invite">) {
  const sp = await props.searchParams;
  const next = safeNext(sp.next);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("id").eq("id", data.user.id).maybeSingle();
  if (profile) redirect(next);
  const settings = await loadSettings(adminClient());
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-16">
      <BrandMark />
      <div className="panel mt-8 p-8">
        <p className="folio">Invitation</p>
        <h1 className="serif mt-2 text-2xl font-bold">{settings.invite_required ? "輸入邀請碼" : "建立帳號"}</h1>
        <p className="mt-2 text-ink-2">
          {settings.invite_required
            ? "目前是邀請制試用。輸入邀請碼後即可建立帳號，取得試用方案：30 分鐘即時協助、60 分鐘模擬面試。"
            : "目前不需要邀請碼，按下建立帳號即可開始使用免費方案。"}
        </p>
        <p className="mt-2 text-sm text-muted">登入帳號：{data.user.email}</p>
        <InviteForm next={next} required={settings.invite_required} />
      </div>
    </main>
  );
}
