import type { Metadata } from "next";
import { Badge, Card, Container, PageTitle } from "@/components/ui/ui";
import { api } from "@/lib/server";
import type { Integrations } from "@/lib/types";

export const metadata: Metadata = { title: "Pricing and access", description: "How Free, Paid and Premium resources work." };
const label = (s?: string) => (s === "ready" ? ["Available", "good"] : s === "development_only" ? ["Development only", "warn"] : ["Not available yet", "warn"]) as [string, "good" | "warn"];
export default async function Pricing() {
  const i = await api<Integrations>("/api/integrations/status"), s = i.ok ? i.data : null;
  const rows: [string, string, string, string?][] = [["Free", "Sign in and download. No payment.", "Downloads", s?.downloads], ["Paid", "Buy once. You keep the resource and every future version, under the license you bought.", "Checkout", s?.payments], ["Premium", "Watch a rewarded ad to unlock 3 premium downloads for 24 hours. Each download uses one.", "Rewarded-ad unlock", s?.rewardedAds]];
  return (
    <Container className="py-12">
      <PageTitle title="Free, Paid and Premium" sub="Every resource is one of three access types. The status badges below show what works today; features that need an external service are marked honestly." />
      <div className="grid gap-5 md:grid-cols-3">{rows.map(([t, d, cap, st]) => { const [txt, tone] = label(st); return <Card key={t} className="p-6"><h2 className="text-lg font-medium">{t}</h2><p className="mt-2 text-sm text-zinc-400">{d}</p><p className="mt-5 flex items-center gap-2 text-sm"><span className="text-zinc-500">{cap}:</span><Badge tone={tone}>{txt}</Badge></p></Card>; })}</div>
      <p className="mt-8 max-w-2xl text-sm text-zinc-500">Access is always decided by the server from your account, never by the page you are looking at. Licenses are versioned and what you buy stays as it was when you bought it.</p>
    </Container>
  );
}
