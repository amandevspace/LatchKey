import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/forms";
import { getMe } from "@/lib/server";
export const metadata: Metadata = { title: "Sign in", robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) { const { next } = await searchParams; if (await getMe()) redirect(next?.startsWith("/") && !next.startsWith("//") ? next : "/account"); return <LoginForm next={next} />; }
