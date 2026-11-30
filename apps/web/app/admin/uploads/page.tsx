import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, PageTitle } from "@/components/ui/ui";
import { api } from "@/lib/server";
import { bytes } from "@/lib/types";

export const metadata: Metadata = { title: "Uploads" };
interface A { id: string; created_at: string; outcome: string; error_code: string | null; problems: string[]; version: string | null; filename: string | null; byte_size: string | null; resource_id: string | null; resource_title: string | null; admin_name: string }
export default async function Uploads({ searchParams }: { searchParams: Promise<{ outcome?: string }> }) {
  const o = (await searchParams).outcome, outcome = o === "accepted" || o === "rejected" ? o : undefined, r = await api<{ items: A[] }>(`/api/admin/upload-attempts?limit=100${outcome ? `&outcome=${outcome}` : ""}`);
  const tab = (v: string | undefined, t: string) => <Link key={t} href={v ? `/admin/uploads?outcome=${v}` : "/admin/uploads"} className={`rounded-md px-3 py-1.5 text-sm ${outcome === v ? "bg-zinc-800 text-white" : "text-zinc-400 hover:bg-zinc-900"}`}>{t}</Link>;
  return (
    <>
      <PageTitle title="Upload attempts" sub="Every package upload, accepted or rejected, with the reasons validation gave." />
      <div className="mb-4 flex gap-1">{[tab(undefined, "All"), tab("rejected", "Rejected"), tab("accepted", "Accepted")]}</div>
      {!r.ok ? <Alert tone="error">Upload attempts could not be loaded.</Alert> : r.data.items.length === 0 ? <p className="rounded-xl border border-dashed border-zinc-700 p-10 text-center text-zinc-400">No upload attempts yet.</p> :
        <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">{r.data.items.map((a) => <li key={a.id} className="space-y-1 px-5 py-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><span>{a.resource_id ? <Link className="hover:text-emerald-300" href={`/admin/resources/${a.resource_id}/versions`}>{a.resource_title ?? "Resource"}</Link> : "Unknown resource"} <span className="font-mono text-zinc-500">{a.version ? `v${a.version}` : ""}</span> <span className="text-zinc-500">{a.filename} {a.byte_size ? `(${bytes(Number(a.byte_size))})` : ""}</span></span><span className="flex items-center gap-2"><Badge tone={a.outcome === "accepted" ? "good" : "bad"}>{a.outcome}</Badge><span className="text-zinc-500">{new Date(a.created_at).toLocaleString()} · {a.admin_name}</span></span></div>
          {a.outcome === "rejected" && <ul className="list-disc pl-5 text-xs text-red-300">{(a.problems.length ? a.problems : [a.error_code ?? "Rejected"]).map((p, i) => <li key={i}>{p}</li>)}</ul>}</li>)}</ul>}
    </>
  );
}
