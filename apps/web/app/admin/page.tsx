import Link from "next/link";
import { Alert, Badge, Card, PageTitle } from "@/components/ui/ui";
import { api } from "@/lib/server";

interface Dash { resources: { draft: number; published: number; archived: number }; versions: { validatedDraft: number; published: number }; failedValidationLast7Days: number; downloadsLast7Days: number;
  drafts: { id: string; title: string; updated_at: string; versions: number }[]; recentUploads: { id: string; created_at: string; outcome: string; version: string | null; filename: string | null; error_code: string | null; resource_title: string | null }[] }
const Stat = ({ label, value, tone }: { label: string; value: number; tone?: string }) => <Card className="p-5"><p className="text-sm text-zinc-400">{label}</p><p className={`mt-1 text-3xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p></Card>;
export default async function Dashboard() {
  const r = await api<Dash>("/api/admin/dashboard");
  if (!r.ok) return <Alert tone="error">The dashboard could not be loaded.</Alert>;
  const d = r.data;
  return (
    <>
      <PageTitle title="Dashboard" sub="Live counts from the database. Nothing here is estimated or sample data." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Stat label="Published resources" value={d.resources.published} /><Stat label="Draft resources" value={d.resources.draft} /><Stat label="Archived resources" value={d.resources.archived} /><Stat label="Downloads, last 7 days" value={d.downloadsLast7Days} />
        <Stat label="Validated draft versions" value={d.versions.validatedDraft} /><Stat label="Published versions" value={d.versions.published} /><Stat label="Failed uploads, last 7 days" value={d.failedValidationLast7Days} tone={d.failedValidationLast7Days ? "text-amber-300" : ""} /></div>
      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="drafts"><h2 id="drafts" className="mb-3 text-lg font-medium">Unpublished drafts</h2>
          {d.drafts.length === 0 ? <p className="text-sm text-zinc-400">No drafts.</p> : <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">{d.drafts.map((x) => <li key={x.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm"><span>{x.title} <span className="text-zinc-500">· {x.versions} version{x.versions === 1 ? "" : "s"}</span></span><span className="flex gap-3"><Link className="text-emerald-300 hover:underline" href={`/admin/resources/${x.id}/edit`}>Edit</Link><Link className="text-emerald-300 hover:underline" href={`/admin/resources/${x.id}/versions`}>Versions</Link></span></li>)}</ul>}</section>
        <section aria-labelledby="uploads"><h2 id="uploads" className="mb-3 text-lg font-medium">Recent uploads</h2>
          {d.recentUploads.length === 0 ? <p className="text-sm text-zinc-400">No uploads yet.</p> : <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">{d.recentUploads.map((u) => <li key={u.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm"><span className="min-w-0 truncate">{u.resource_title ?? "Unknown resource"} <span className="font-mono text-zinc-500">{u.version ? `v${u.version}` : ""}</span></span><span className="flex items-center gap-2 whitespace-nowrap"><Badge tone={u.outcome === "accepted" ? "good" : "bad"}>{u.outcome}</Badge><span className="text-zinc-500">{new Date(u.created_at).toLocaleString()}</span></span></li>)}</ul>}</section>
      </div>
    </>
  );
}
