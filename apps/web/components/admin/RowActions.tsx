"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { call } from "@/lib/client";
export function RowActions({ id, status }: { id: string; status: string }) {
  const router = useRouter(), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const act = async (what: "archive" | "restore") => { if (what === "archive" && !confirm("Archive this resource? It leaves the catalog, and buyers keep access.")) return; setBusy(true); setErr(""); const r = await call("POST", `/api/admin/resources/${id}/${what}`, {}); setBusy(false); r.ok ? router.refresh() : setErr(r.error?.message ?? "Failed"); };
  const cls = "text-sm text-emerald-300 hover:underline disabled:opacity-50";
  return <span className="flex justify-end gap-4"><Link className={cls} href={`/admin/resources/${id}/versions`}>Versions</Link>{status === "archived" ? <button className={cls} disabled={busy} onClick={() => act("restore")}>Restore</button> : <button className={cls} disabled={busy} onClick={() => act("archive")}>Archive</button>}{err && <span role="alert" className="text-xs text-red-400">{err}</span>}</span>;
}
