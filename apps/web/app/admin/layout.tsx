import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert, Container } from "@/components/ui/ui";
import { getMe } from "@/lib/server";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · Admin" }, robots: { index: false, follow: false } };
/**
 * UI guard only: it decides what to RENDER. Every admin API endpoint independently checks the administrator role on the server,
 * so hiding these pages is a convenience, not the security control.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) redirect("/login?next=/admin");
  if (me.role !== "admin") return <Container className="py-24"><Alert tone="error" title="Administrators only">Your account does not have access to this area.</Alert></Container>;
  const link = "rounded-md px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-900 hover:text-white";
  return <Container className="py-8"><nav aria-label="Admin" className="mb-8 flex flex-wrap gap-1 border-b border-zinc-800 pb-4"><Link className={link} href="/admin">Dashboard</Link><Link className={link} href="/admin/resources">Resources</Link><Link className={link} href="/admin/resources/new">New resource</Link><Link className={link} href="/admin/uploads">Uploads</Link></nav>{children}</Container>;
}
