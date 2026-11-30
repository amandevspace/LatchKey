import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, ButtonLink, Card, Container, PageTitle } from "@/components/ui/ui";
import { ResendVerification } from "@/components/auth/forms";
import { ResourceEmptyState } from "@/components/resources/ResourceEmptyState";
import { api, requireUser } from "@/lib/server";
import type { LicenseDTO } from "@/lib/types";

export const metadata: Metadata = { title: "Your account", robots: { index: false } };
interface Lib { purchases: { slug: string; title: string; shortDescription: string; resourceType: string; status: string; purchasedAt: string; latestVersion: string | null; license: LicenseDTO }[]; premium: { creditsLeft: number; expiresAt: string } | null; recentDownloads: { id: string; at: string; slug: string; title: string; version: string; reason: string }[] }
export default async function Account() {
  const me = await requireUser("/account"), lib = await api<Lib>("/api/account/library");
  return (
    <Container className="py-12">
      <PageTitle title="Your account" />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5"><h2 className="font-medium">Profile</h2><dl className="mt-3 space-y-2 text-sm"><div><dt className="text-zinc-500">Name</dt><dd>{me.name}</dd></div><div><dt className="text-zinc-500">Email</dt><dd className="flex items-center gap-2">{me.email}{me.emailVerified ? <Badge tone="good">verified</Badge> : <Badge tone="warn">not verified</Badge>}</dd></div></dl>{!me.emailVerified && <div className="mt-4"><ResendVerification /></div>}</Card>
        <Card className="p-5 lg:col-span-2"><h2 className="font-medium">Premium access</h2>{lib.ok && lib.data.premium ? <p className="mt-3 text-sm text-zinc-300"><strong>{lib.data.premium.creditsLeft}</strong> premium download{lib.data.premium.creditsLeft === 1 ? "" : "s"} left until {new Date(lib.data.premium.expiresAt).toLocaleString()}.</p> : <p className="mt-3 text-sm text-zinc-400">No active premium unlock. Rewarded-ad unlock is not available yet.</p>}</Card>
      </div>
      <h2 className="mb-4 mt-12 text-xl font-semibold">Owned resources</h2>
      {!lib.ok ? <Alert tone="error">Your library could not be loaded. Please try again.</Alert> : lib.data.purchases.length === 0 ? <ResourceEmptyState title="Nothing purchased yet" action={<ButtonLink href="/resources" variant="outline">Browse resources</ButtonLink>}>Purchased resources appear here with the license you bought. Purchasing is not available yet.</ResourceEmptyState> :
        <div className="grid gap-4 md:grid-cols-2">{lib.data.purchases.map((p) => <Card key={p.slug} className="p-5"><div className="flex items-start justify-between gap-3"><Link className="font-medium hover:text-emerald-300" href={`/resources/${p.slug}`}>{p.title}</Link><Badge>{p.resourceType}</Badge></div><p className="mt-1 text-sm text-zinc-400">{p.shortDescription}</p><p className="mt-3 text-xs text-zinc-500">Purchased {new Date(p.purchasedAt).toLocaleDateString()} · license {p.license.title} v{p.license.version}{p.status === "archived" && " · archived (you keep access)"}</p></Card>)}</div>}
      <div className="mt-10 flex items-center justify-between"><h2 className="text-xl font-semibold">Recent downloads</h2><ButtonLink href="/account/downloads" variant="ghost">All downloads</ButtonLink></div>
      {lib.ok && lib.data.recentDownloads.length > 0 ? <ul className="mt-4 divide-y divide-zinc-800 rounded-xl border border-zinc-800">{lib.data.recentDownloads.slice(0, 5).map((d) => <li key={d.id} className="flex flex-wrap justify-between gap-2 px-5 py-3 text-sm"><Link href={`/resources/${d.slug}`} className="hover:text-emerald-300">{d.title} <span className="font-mono text-zinc-500">v{d.version}</span></Link><span className="text-zinc-500">{new Date(d.at).toLocaleString()}</span></li>)}</ul> : <p className="mt-4 text-sm text-zinc-400">No downloads yet.</p>}
    </Container>
  );
}
