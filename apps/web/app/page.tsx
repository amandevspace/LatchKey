import { ButtonLink, Card, Container } from "@/components/ui/ui";
import { ResourceGrid } from "@/components/resources/ResourceCard";
import { ResourceEmptyState } from "@/components/resources/ResourceEmptyState";
import { api } from "@/lib/server";
import type { Card as C, Page } from "@/lib/types";

const TIERS = [["Free", "Create an account and download. No payment.", "free"], ["Paid", "Buy once and keep it, with every future version.", "paid"], ["Premium", "Unlock a limited number of downloads by watching a rewarded ad.", "premium"]] as const;
export default async function Home() {
  const r = await api<Page<C>>("/api/resources?limit=6");
  return (
    <>
      <section className="border-b border-zinc-800/80 bg-[radial-gradient(60%_50%_at_50%_0%,rgba(52,211,153,0.10),transparent)]">
        <Container className="py-20 text-center sm:py-28">
          <p className="font-mono text-sm text-emerald-300">UI resources for developers</p>
          <h1 className="mx-auto mt-4 max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">Interface parts you can read, trust and ship.</h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-zinc-400">Original components, sections and effects with clear licenses, versioned releases and source you can inspect.</p>
          <div className="mt-8 flex justify-center gap-3"><ButtonLink href="/resources">Browse resources</ButtonLink><ButtonLink href="/pricing" variant="outline">How access works</ButtonLink></div>
        </Container>
      </section>
      <Container className="py-16">
        <div className="mb-8 flex items-end justify-between"><h2 className="text-2xl font-semibold tracking-tight">Latest resources</h2>{r.ok && r.data.total > 0 && <ButtonLink href="/resources" variant="ghost">View all</ButtonLink>}</div>
        {!r.ok ? <ResourceEmptyState title="Resources are unavailable right now">We could not reach the catalog. Please try again shortly.</ResourceEmptyState>
          : r.data.items.length ? <ResourceGrid items={r.data.items} />
          : <ResourceEmptyState title="No resources published yet">The catalog is empty. New resources appear here automatically as soon as they are published.</ResourceEmptyState>}
      </Container>
      <Container className="pb-8"><div className="grid gap-5 md:grid-cols-3">{TIERS.map(([t, d]) => <Card key={t} className="p-6"><h3 className="font-medium">{t}</h3><p className="mt-2 text-sm text-zinc-400">{d}</p></Card>)}</div></Container>
    </>
  );
}
