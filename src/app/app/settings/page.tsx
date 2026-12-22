import { requireProfile } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { liveRemainingSeconds, mockRemainingSeconds } from "@/core/quota";
import { SettingsForm } from "./SettingsForm";

export const metadata = { title: "設定" };

export default async function SettingsPage() {
  const { profile } = await requireProfile("/app/settings");
  const plans = await loadPlans(adminClient());
  const plan = plans[profile.plan_id] ?? plans.free;
  const s = profile.settings ?? {};
  const mockLeft = mockRemainingSeconds(profile, plan);
  return (
    <main className="mx-auto max-w-3xl px-6 py-10" data-testid="settings-page">
      <p className="folio">Settings</p>
      <h1 className="serif mt-2 text-3xl font-bold">設定</h1>
      <section className="panel mt-6 p-5 text-sm" data-testid="settings-plan">
        <h2 className="serif text-lg font-bold">方案與額度</h2>
        <p className="mt-2">
          目前方案：<strong>{plan.name}</strong>
          {profile.plan_expires_at && <>（到期日 {new Date(profile.plan_expires_at).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei" })}）</>}
        </p>
        <p className="mt-1">即時協助剩 {Math.floor(liveRemainingSeconds(profile, plan) / 60)} 分鐘；模擬面試{mockLeft == null ? "依方案規則" : `剩 ${Math.floor(mockLeft / 60)} 分鐘`}。</p>
      </section>
      <SettingsForm
        initial={{ display_mode: s.display_mode ?? "points", zh_assist: s.zh_assist ?? true, save_own_audio: s.save_own_audio === true }}
      />
    </main>
  );
}
