import { redirect } from "next/navigation";
import { SignOut } from "@/components/SignOut";
import { Gate } from "@/components/Gate";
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
    <Gate title={settings.invite_required ? "輸入邀請碼" : "建立帳號"}>
      <InviteForm next={next} required={settings.invite_required} />
      <SignOut className="rule mt-10 flex flex-wrap items-center justify-between gap-x-4 pt-3">
        <span className="min-w-0">{data.user.email}</span>
        <button className="link" type="submit">換一個帳號</button>
      </SignOut>
    </Gate>
  );
}
