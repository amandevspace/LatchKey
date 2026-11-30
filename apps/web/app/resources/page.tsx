import type { Metadata } from "next";
import { Container, PageTitle } from "@/components/ui/ui";
import { ResourceGrid } from "@/components/resources/ResourceCard";
import { ResourceEmptyState } from "@/components/resources/ResourceEmptyState";
import { ResourceFilters } from "@/components/resources/ResourceFilters";
import { Pagination } from "@/components/resources/Pagination";
import { api } from "@/lib/server";
import type { Card, Page } from "@/lib/types";

export const metadata: Metadata = { title: "Resources", description: "Browse UI components, sections, effects and templates." };
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export default async function Catalog({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams, f = { q: one(sp.q), category: one(sp.category), type: one(sp.type), access: one(sp.access), sort: one(sp.sort) }, page = Math.max(1, Number(one(sp.page)) || 1);
  const qs = new URLSearchParams(); for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v); qs.set("page", String(page)); qs.set("limit", "12");
  const [list, cats] = await Promise.all([api<Page<Card>>(`/api/resources?${qs}`), api<{ items: { slug: string; name: string }[] }>("/api/categories")]);
  const filtered = Object.values(f).some(Boolean);
  return (
    <Container className="py-12">
      <PageTitle title="Resources" sub="Search and filter published resources. Everything here is real inventory uploaded by the site owner." />
      <ResourceFilters values={f} categories={cats.ok ? cats.data.items : []} />
      {list.status === 400 ? <ResourceEmptyState title="That filter is not valid">Clear the filters and try again.</ResourceEmptyState>
        : !list.ok ? <ResourceEmptyState title="Could not load resources">The catalog is temporarily unavailable. Please try again.</ResourceEmptyState>
        : list.data.items.length === 0 ? <ResourceEmptyState title={filtered ? "No resources match" : "No resources published yet"}>{filtered ? "Try a different search or remove a filter." : "New resources appear here automatically as soon as they are published."}</ResourceEmptyState>
        : <><p className="mb-4 text-sm text-zinc-500" aria-live="polite">{list.data.total} resource{list.data.total === 1 ? "" : "s"}</p><ResourceGrid items={list.data.items} /><Pagination page={page} hasNext={list.data.hasNext} total={list.data.total} limit={list.data.limit} basePath="/resources" params={f} /></>}
    </Container>
  );
}
