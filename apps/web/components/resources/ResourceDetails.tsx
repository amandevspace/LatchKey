import { Badge, Card } from "@/components/ui/ui";
import { bytes, type Detail, type LicenseDTO } from "@/lib/types";
import { ResourceAccessBadge } from "./ResourceCard";
import { ResourceThumbnailPlaceholder } from "./placeholders";

export function LicenseSummary({ license, heading = "License" }: { license: LicenseDTO | null; heading?: string }) {
  if (!license) return null;
  const rows: [string, boolean][] = [["Personal use", license.terms.personal], ["Commercial use", license.terms.commercial], ["Client projects", license.terms.clientProjects], ["Redistribution", license.terms.redistribution], ["Resale", license.terms.resale], ["White label", license.terms.whiteLabel]];
  return (
    <Card className="p-5"><h3 className="font-medium">{heading}</h3><p className="mt-1 text-sm text-zinc-400">{license.title} <span className="font-mono">v{license.version}</span></p>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">{rows.map(([k, v]) => <li key={k} className="flex items-center gap-2"><span aria-hidden className={v ? "text-emerald-400" : "text-zinc-600"}>{v ? "✓" : "✕"}</span><span className={v ? "" : "text-zinc-500"}>{k}</span><span className="sr-only">{v ? "allowed" : "not allowed"}</span></li>)}</ul></Card>
  );
}
/** Gallery images and the sandboxed live preview. The preview runs on a separate origin and WITHOUT allow-same-origin, so it cannot touch our cookies or APIs. */
export function ResourcePreviewGallery({ r }: { r: Detail }) {
  const imgs = r.images;
  return (
    <div className="space-y-4">
      {r.previewUrl && <div className="overflow-hidden rounded-xl border border-zinc-800"><iframe title={`Live preview of ${r.title}`} src={r.previewUrl} sandbox="allow-scripts" referrerPolicy="no-referrer" loading="lazy" className="h-[420px] w-full bg-white" /></div>}
      {imgs.length > 0 ? <div className="grid gap-3 sm:grid-cols-2">{imgs.map((i) => <img key={i.id} src={i.url} alt={i.alt || `${r.title} ${i.kind}`} loading="lazy" className="w-full rounded-xl border border-zinc-800 object-cover" />)}</div>
        : !r.previewUrl && <div className="overflow-hidden rounded-xl border border-zinc-800"><ResourceThumbnailPlaceholder type={r.resourceType} /></div>}
    </div>
  );
}
export function ResourceDetails({ r }: { r: Detail }) {
  const deps = Object.entries(r.dependencies);
  return (
    <div className="space-y-8">
      <div><div className="mb-3 flex flex-wrap items-center gap-2"><ResourceAccessBadge accessType={r.accessType} priceMinor={r.priceMinor} currency={r.currency} /><Badge>{r.resourceType}</Badge>{r.category && <Badge>{r.category.name}</Badge>}{r.status !== "published" && <Badge tone="warn">{r.status}</Badge>}</div>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{r.title}</h1><p className="mt-3 text-lg text-zinc-400">{r.shortDescription}</p></div>
      <ResourcePreviewGallery r={r} />
      {r.longDescription && <section aria-labelledby="about"><h2 id="about" className="mb-2 text-lg font-medium">About this resource</h2><p className="whitespace-pre-line text-zinc-300">{r.longDescription}</p></section>}
      <section aria-labelledby="tech"><h2 id="tech" className="mb-3 text-lg font-medium">Technical details</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-zinc-800 p-5 text-sm sm:grid-cols-3">
          {([["Framework", r.framework], ["Styling", r.styling], ["Language", r.language], ["Responsive", r.responsive ? "Yes" : "No"], ["Dark mode", r.darkMode ? "Yes" : "No"], ["Accessibility", r.accessibilityStatus]] as const).map(([k, v]) => <div key={k}><dt className="text-zinc-500">{k}</dt><dd className="mt-0.5">{v}</dd></div>)}
        </dl>
        {deps.length > 0 && <p className="mt-3 text-sm text-zinc-400">Dependencies: {deps.map(([k, v]) => <code key={k} className="mr-2 rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-xs">{k}@{v}</code>)}</p>}
        {(r.demoUrl || r.figmaUrl || r.githubUrl) && <p className="mt-3 flex flex-wrap gap-4 text-sm">{r.demoUrl && <a className="text-emerald-300 underline-offset-4 hover:underline" href={r.demoUrl} rel="noopener noreferrer" target="_blank">Demo</a>}{r.figmaUrl && <a className="text-emerald-300 underline-offset-4 hover:underline" href={r.figmaUrl} rel="noopener noreferrer" target="_blank">Figma</a>}{r.githubUrl && <a className="text-emerald-300 underline-offset-4 hover:underline" href={r.githubUrl} rel="noopener noreferrer" target="_blank">GitHub</a>}</p>}
      </section>
      {r.codePreview && <section aria-labelledby="code"><h2 id="code" className="mb-2 text-lg font-medium">Code</h2><pre className="overflow-x-auto rounded-xl border border-zinc-800 bg-black p-4 text-sm"><code className="font-mono">{r.codePreview}</code></pre></section>}
      {r.versions.length > 0 && <section aria-labelledby="versions"><h2 id="versions" className="mb-3 text-lg font-medium">Versions</h2>
        <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">{r.versions.map((v, i) => <li key={v.id} className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 text-sm"><span><span className="font-mono">v{v.version}</span>{i === 0 && <Badge tone="good" className="ml-2">latest</Badge>}</span><span className="text-zinc-500">{new Date(v.publishedAt).toLocaleDateString("en-US", { dateStyle: "medium" })} · {bytes(v.fileSize)}</span>{v.releaseNotes && <span className="w-full text-zinc-400">{v.releaseNotes}</span>}</li>)}</ul></section>}
    </div>
  );
}
