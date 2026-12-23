import { requireProfile } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { SignOut } from "@/components/SignOut";
import { QuotaCard } from "@/components/QuotaCard";
import { SettingsForm } from "./SettingsForm";

export const metadata = { title: "帳號" };

export default async function SettingsPage() {
  const { user, profile } = await requireProfile("/app/settings");
  const plans = await loadPlans(adminClient());
  const plan = plans[profile.plan_id] ?? plans.free;
  const s = profile.settings ?? {};
  return (
    <main id="main" className="page" data-testid="settings-page">
      <h1 className="title">帳號</h1>
      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
        <p className="min-w-0">{user.email}</p>
        <SignOut>
          <button className="btn btn-line btn-sm" type="submit">登出</button>
        </SignOut>
      </div>
      <div className="mt-4" data-testid="settings-plan">
        <QuotaCard profile={profile} plan={plan} />
      </div>
      <SettingsForm
        initial={{ display_mode: s.display_mode ?? "points", zh_assist: s.zh_assist ?? true, save_own_audio: s.save_own_audio === true }}
      />
    </main>
  );
}
