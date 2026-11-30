import type { Metadata } from "next";
import { Alert, Container } from "@/components/ui/ui";
import { ResetForm } from "@/components/auth/forms";
export const metadata: Metadata = { title: "Choose a new password", robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) { const { token } = await searchParams; return token ? <ResetForm token={token} /> : <Container className="max-w-md py-16"><Alert tone="error">This reset link is incomplete. Request a new one.</Alert></Container>; }
