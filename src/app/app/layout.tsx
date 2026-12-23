import { AppHeader } from "@/components/AppHeader";
import { requireProfile } from "@/lib/auth";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const { isAdmin } = await requireProfile("/app");
  return (
    <>
      <AppHeader isAdmin={isAdmin} />
      {children}
    </>
  );
}
