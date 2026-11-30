import type { ReactNode } from "react";
export function ResourceEmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-zinc-700 px-6 py-16 text-center">
      <div aria-hidden className="mb-5 grid h-14 w-14 place-items-center rounded-xl border border-zinc-700 bg-zinc-900 font-mono text-xl text-emerald-300">{"</>"}</div>
      <h2 className="text-lg font-medium">{title}</h2>{children && <p className="mt-2 max-w-md text-sm text-zinc-400">{children}</p>}{action && <div className="mt-6">{action}</div>}
    </div>
  );
}
