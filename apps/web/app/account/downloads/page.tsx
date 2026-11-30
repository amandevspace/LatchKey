import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, Container, PageTitle } from "@/components/ui/ui";
import { Pagination } from "@/components/resources/Pagination";
import { ResourceEmptyState } from "@/components/resources/ResourceEmptyState";
import { api, requireUser } from "@/lib/server";
import type { Page } from "@/lib/types";

export const metadata: Metadata = { title: "Your downloads", robots: { index: false } };
const REASON: Record<string, string> = { free: "Free", purchase: "Purchased", ad_unlock: "Premium unlock", admin: "Administrator" };
export default async function Downloads({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireUser("/account/downloads"); const page = Math.max(1, Number((await searchParams).page) || 1);
  const r = await api<Page<{ id: string; at: string; slug: string; title: string; version: string; reason: string; creditSpent: boolean }>>(`/api/account/downloads?page=${page}&limit=20`);
  return (
    <Container className="py-12"><PageTitle title="Your downloads" sub="Resources you have downloaded. Open a resource to download another version." />
      {!r.ok ? <Alert tone="error">Your downloads could not be loaded.</Alert> : r.data.items.length === 0 ? <ResourceEmptyState title="No downloads yet">When you download a resource it is listed here.</ResourceEmptyState> :
        <><ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">{r.data.items.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"><Link href={`/resources/${d.slug}`} className="hover:text-emerald-300">{d.title} <span className="font-mono text-zinc-500">v{d.version}</span></Link><span className="flex items-center gap-3 text-zinc-500"><Badge>{REASON[d.reason] ?? d.reason}</Badge>{new Date(d.at).toLocaleString()}</span></li>)}</ul>
        <Pagination page={page} hasNext={r.data.hasNext} total={r.data.total} limit={r.data.limit} basePath="/account/downloads" params={{}} /></>}
    </Container>
  );
}
