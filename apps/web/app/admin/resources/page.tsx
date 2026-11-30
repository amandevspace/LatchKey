import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, ButtonLink, Container, PageTitle } from "@/components/ui/ui";
import { RowActions } from "@/components/admin/RowActions";
import { Pagination } from "@/components/resources/Pagination";
import { api } from "@/lib/server";
import { money, type Page } from "@/lib/types";

export const metadata: Metadata = { title: "Resources" };
interface Row { id: string; slug: string; title: string; status: string; access_type: string; resource_type: string; price_minor: number; updated_at: string }
export default async function List({ searchParams }: { searchParams: Promise<{ status?: string; page?: string }> }) {
  const sp = await searchParams, page = Math.max(1, Number(sp.page) || 1), status = ["draft", "published", "archived"].includes(sp.status ?? "") ? sp.status : undefined;
  const r = await api<Page<Row>>(`/api/admin/resources?page=${page}&limit=25${status ? `&status=${status}` : ""}`);
  const tab = (s: string | undefined, t: string) => <Link key={t} href={s ? `/admin/resources?status=${s}` : "/admin/resources"} className={`rounded-md px-3 py-1.5 text-sm ${status === s ? "bg-zinc-800 text-white" : "text-zinc-400 hover:bg-zinc-900"}`}>{t}</Link>;
  return (
    <>
      <div className="flex items-start justify-between gap-4"><PageTitle title="Resources" /><ButtonLink href="/admin/resources/new">New resource</ButtonLink></div>
      <div className="mb-4 flex gap-1">{[tab(undefined, "All"), tab("draft", "Drafts"), tab("published", "Published"), tab("archived", "Archived")]}</div>
      {!r.ok ? <Alert tone="error">Resources could not be loaded.</Alert> : r.data.items.length === 0 ? <p className="rounded-xl border border-dashed border-zinc-700 p-10 text-center text-zinc-400">No resources here yet. Create one to start uploading.</p> :
        <div className="overflow-x-auto rounded-xl border border-zinc-800"><table className="w-full text-left text-sm"><thead className="border-b border-zinc-800 text-zinc-400"><tr><th className="px-4 py-3 font-medium">Title</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 font-medium">Type</th><th className="px-4 py-3 font-medium">Access</th><th className="px-4 py-3 font-medium">Updated</th><th className="px-4 py-3" /></tr></thead>
          <tbody className="divide-y divide-zinc-800">{r.data.items.map((x) => <tr key={x.id}><td className="px-4 py-3"><Link className="hover:text-emerald-300" href={`/admin/resources/${x.id}/edit`}>{x.title}</Link></td><td className="px-4 py-3"><Badge tone={x.status === "published" ? "good" : x.status === "draft" ? "warn" : "neutral"}>{x.status}</Badge></td><td className="px-4 py-3 font-mono text-xs">{x.resource_type}</td><td className="px-4 py-3">{x.access_type}{x.price_minor > 0 && ` · ${money(x.price_minor)}`}</td><td className="px-4 py-3 text-zinc-500">{new Date(x.updated_at).toLocaleDateString()}</td><td className="px-4 py-3"><RowActions id={x.id} status={x.status} /></td></tr>)}</tbody></table></div>}
      {r.ok && <Pagination page={page} hasNext={r.data.hasNext} total={r.data.total} limit={r.data.limit} basePath="/admin/resources" params={{ status }} />}
    </>
  );
}
