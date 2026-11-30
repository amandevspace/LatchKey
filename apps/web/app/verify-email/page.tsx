import type { Metadata } from "next";
import { Alert, Container } from "@/components/ui/ui";
import { VerifyEmail } from "@/components/auth/forms";
export const metadata: Metadata = { title: "Verify email", robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) { const { token } = await searchParams; return token ? <VerifyEmail token={token} /> : <Container className="max-w-md py-16"><Alert tone="error">This verification link is incomplete.</Alert></Container>; }
