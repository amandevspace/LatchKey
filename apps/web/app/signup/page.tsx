import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignupForm } from "@/components/auth/forms";
import { getMe } from "@/lib/server";
export const metadata: Metadata = { title: "Create account", robots: { index: false } };
export default async function Page() { if (await getMe()) redirect("/account"); return <SignupForm />; }
