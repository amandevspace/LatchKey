import Link from "next/link";
import { cn } from "@/lib/cn";
export function Pagination({ page, hasNext, total, limit, basePath, params }: { page: number; hasNext: boolean; total: number; limit: number; basePath: string; params: Record<string, string | undefined> }) {
  const href = (p: number) => { const s = new URLSearchParams(); for (const [k, v] of Object.entries(params)) if (v) s.set(k, v); if (p > 1) s.set("page", String(p)); return `${basePath}${s.size ? `?${s}` : ""}`; };
  const pages = Math.max(1, Math.ceil(total / limit)); if (pages === 1) return null;
  const link = "rounded-lg border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-900";
  return (
    <nav aria-label="Pagination" className="mt-10 flex items-center justify-between">
      {page > 1 ? <Link href={href(page - 1)} rel="prev" className={link}>Previous</Link> : <span className={cn(link, "pointer-events-none opacity-40")} aria-disabled>Previous</span>}
      <span className="text-sm text-zinc-400" aria-current="page">Page {page} of {pages}</span>
      {hasNext ? <Link href={href(page + 1)} rel="next" className={link}>Next</Link> : <span className={cn(link, "pointer-events-none opacity-40")} aria-disabled>Next</span>}
    </nav>
  );
}
