import { AppHeader } from "@/components/AppHeader";
import { requireProfile } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const { user, profile, isAdmin } = await requireProfile("/app");
  const plans = await loadPlans(adminClient());
  return (
    <>
      <AppHeader email={user.email ?? ""} isAdmin={isAdmin} planName={plans[profile.plan_id]?.name ?? profile.plan_id} />
      {children}
    </>
  );
}
