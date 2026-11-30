"use client";
import { useRouter } from "next/navigation";
import { call } from "@/lib/client";
export function LogoutButton() {
  const router = useRouter();
  return <button className="rounded-md px-2.5 py-1.5 text-sm text-zinc-300 hover:bg-zinc-900 hover:text-white" onClick={async () => { await call("POST", "/api/auth/logout", {}); router.push("/"); router.refresh(); }}>Sign out</button>;
}
