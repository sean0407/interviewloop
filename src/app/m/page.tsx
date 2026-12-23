import { PhoneViewer } from "./PhoneViewer";

export const metadata = { title: "接上電腦" };

export default async function PhonePage(props: PageProps<"/m">) {
  const sp = await props.searchParams;
  const code = typeof sp.c === "string" ? sp.c.replace(/\D/g, "").slice(0, 6) : "";
  return <PhoneViewer initialCode={code} />;
}
