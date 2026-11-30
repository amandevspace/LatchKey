import Link from "next/link";
import { getMe } from "@/lib/server";
import { LogoutButton } from "./LogoutButton";
import { Container } from "@/components/ui/ui";

export async function Header() {
  const me = await getMe();
  const link = "rounded-md px-2.5 py-1.5 text-sm text-zinc-300 hover:bg-zinc-900 hover:text-white";
  return (
    <header className="border-b border-zinc-800/80">
      <Container className="flex h-16 items-center justify-between gap-4">
        <div className="flex items-center gap-6"><Link href="/" className="font-mono text-lg font-semibold tracking-tight">latch<span className="text-emerald-400">key</span></Link>
          <nav aria-label="Main" className="hidden items-center gap-1 sm:flex"><Link className={link} href="/resources">Resources</Link><Link className={link} href="/pricing">Pricing</Link>{me?.role === "admin" && <Link className={link} href="/admin">Admin</Link>}</nav></div>
        <nav aria-label="Account" className="flex items-center gap-1">
          {me ? <><Link className={link} href="/account">Account</Link><LogoutButton /></> : <><Link className={link} href="/login">Sign in</Link><Link href="/signup" className="rounded-lg bg-emerald-400 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-emerald-300">Sign up</Link></>}
        </nav>
      </Container>
    </header>
  );
}
export function Footer() {
  return (
    <footer className="mt-24 border-t border-zinc-800/80 py-10 text-sm text-zinc-500">
      <Container className="flex flex-wrap items-center justify-between gap-4"><span>© {new Date().getFullYear()} Latchkey</span>
        <nav aria-label="Footer" className="flex gap-5"><Link href="/resources" className="hover:text-zinc-300">Resources</Link><Link href="/pricing" className="hover:text-zinc-300">Pricing</Link><Link href="/terms" className="hover:text-zinc-300">Terms</Link><Link href="/privacy" className="hover:text-zinc-300">Privacy</Link></nav></Container>
    </footer>
  );
}
