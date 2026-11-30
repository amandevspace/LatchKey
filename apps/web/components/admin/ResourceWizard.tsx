"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ACCESS_TYPES, PROVENANCE_CHECKLIST_KEYS, RESOURCE_TYPES } from "@latchkey/shared";
import { Alert, Badge, Button, Card, Field, Input, Select, Textarea } from "@/components/ui/ui";
import { call, upload, type ClientResult } from "@/lib/client";
import { bytes, money } from "@/lib/types";

const CHECKS: Record<string, string> = { rights: "I created this work or have the rights to it.", ai_output_reviewed: "I reviewed all AI-generated output.", substantially_refined_and_tested: "I substantially refined and tested the final product.",
  no_third_party_template_copied: "I did not intentionally copy a third-party commercial template.", third_party_assets_documented: "All third-party assets are documented.", redistribution_rights_compatible: "All included assets have compatible redistribution rights.",
  license_present: "LICENSE.md is present in the package.", third_party_assets_file_present: "THIRD_PARTY_ASSETS.md is present in the package." };
const STEPS = ["Details", "Package", "Provenance", "Review", "Publish"];
const slugify = (t: string) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
function Problems({ r }: { r?: ClientResult | null }) { if (!r || r.ok) return null; const d = r.error?.details ?? []; return <Alert tone="error" title={r.error?.message}>{d.length > 0 && <ul className="mt-1 list-disc pl-5">{d.map((x, i) => <li key={i}>{x.path && x.path !== "package" ? <span className="font-mono">{x.path}: </span> : null}{x.message}</li>)}</ul>}</Alert>; }
type Any = any;

export function ResourceWizard({ resourceId, startStep = 1 }: { resourceId?: string; startStep?: number }) {
  const [step, setStep] = useState(startStep), [rid, setRid] = useState(resourceId), [res, setRes] = useState<Any>(null), [versionId, setVersionId] = useState(""), [loadErr, setLoadErr] = useState(""), [lk, setLk] = useState<Any>({ cats: [], tags: [], lics: [] });
  const reload = useCallback(async (id?: string) => { const i = id ?? rid; if (!i) return null; const r = await call("GET", `/api/admin/resources/${i}`); if (!r.ok) { setLoadErr(r.error?.message ?? "Could not load this resource."); return null; } setRes(r.data.resource); return r.data.resource; }, [rid]);
  const loadLookups = useCallback(async () => { const [c, t, l] = await Promise.all([call("GET", "/api/admin/categories"), call("GET", "/api/admin/tags"), call("GET", "/api/admin/licenses")]); setLk({ cats: c.data?.items ?? [], tags: t.data?.items ?? [], lics: l.data?.items ?? [] }); }, []);
  useEffect(() => { loadLookups(); reload(); }, [loadLookups, reload]);
  useEffect(() => { if (res && !versionId && res.versions[0]) setVersionId(res.versions[0].id); }, [res, versionId]);
  const go = (n: number) => (rid || n === 1) && setStep(n);
  return (
    <div>
      <ol className="mb-8 flex flex-wrap gap-2" aria-label="Steps">{STEPS.map((s, i) => <li key={s}><button type="button" onClick={() => go(i + 1)} disabled={!rid && i > 0} aria-current={step === i + 1 ? "step" : undefined} className={`rounded-full border px-4 py-1.5 text-sm ${step === i + 1 ? "border-emerald-400 text-emerald-300" : "border-zinc-700 text-zinc-400"} disabled:opacity-40`}>{i + 1}. {s}</button></li>)}</ol>
      {loadErr && <div className="mb-4"><Alert tone="error">{loadErr}</Alert></div>}
      {res && <p className="mb-6 flex flex-wrap items-center gap-2 text-sm text-zinc-400"><span className="text-zinc-200">{res.title}</span><Badge tone={res.status === "published" ? "good" : res.status === "draft" ? "warn" : "neutral"}>{res.status}</Badge>{res.status === "published" && <Link className="text-emerald-300 hover:underline" href={`/resources/${res.slug}`}>View public page</Link>}</p>}
      {step === 1 && <DetailsStep res={res} lk={lk} reloadLookups={loadLookups} onSaved={async (id) => { setRid(id); await reload(id); }} onNext={() => setStep(2)} />}
      {step === 2 && rid && <UploadStep rid={rid} res={res} lk={lk} versionId={versionId} setVersionId={setVersionId} reload={reload} onNext={() => setStep(3)} />}
      {step === 3 && rid && <ProvenanceStep versionId={versionId} versions={res?.versions ?? []} setVersionId={setVersionId} reload={reload} onNext={() => setStep(4)} />}
      {step === 4 && rid && <ReviewStep rid={rid} res={res} versionId={versionId} lk={lk} onNext={() => setStep(5)} />}
      {step === 5 && rid && <PublishStep rid={rid} res={res} versionId={versionId} reload={reload} />}
    </div>
  );
}

function DetailsStep({ res, lk, reloadLookups, onSaved, onNext }: { res: Any; lk: Any; reloadLookups: () => void; onSaved: (id: string) => Promise<void>; onNext: () => void }) {
  const [f, setF] = useState<Any>({ title: "", slug: "", shortDescription: "", longDescription: "", resourceType: "component", accessType: "free", price: "", categoryId: "", tagIds: [], licenseId: "", framework: "nextjs", styling: "tailwind", language: "typescript", demoUrl: "", figmaUrl: "", githubUrl: "", lemonProductId: "", lemonVariantId: "" });
  const [slugEdited, setSlugEdited] = useState(false), [thumb, setThumb] = useState<File | null>(null), [alt, setAlt] = useState(""), [busy, setBusy] = useState(false), [r, setR] = useState<ClientResult | null>(null), [ok, setOk] = useState(false);
  useEffect(() => { if (res) setF({ title: res.title, slug: res.slug, shortDescription: res.shortDescription, longDescription: res.longDescription, resourceType: res.resourceType, accessType: res.accessType, price: res.priceMinor ? String(res.priceMinor / 100) : "", categoryId: res.categoryId ?? "", tagIds: res.tags.map((t: Any) => t.id), licenseId: res.licenseId ?? "", framework: res.framework, styling: res.styling, language: res.language, demoUrl: res.demoUrl ?? "", figmaUrl: res.figmaUrl ?? "", githubUrl: res.githubUrl ?? "", lemonProductId: res.lemonProductId ?? "", lemonVariantId: res.lemonVariantId ?? "" }); }, [res?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = !!res && res.status !== "draft", set = (k: string, v: Any) => setF((p: Any) => ({ ...p, [k]: v })), fe = Object.fromEntries((r?.error?.details ?? []).map((d) => [d.path, d.message])) as Record<string, string>;
  const body = () => { const b: Any = { title: f.title, shortDescription: f.shortDescription, longDescription: f.longDescription, categoryId: f.categoryId || null, tagIds: f.tagIds, demoUrl: f.demoUrl || null, figmaUrl: f.figmaUrl || null, githubUrl: f.githubUrl || null };
    if (!locked) Object.assign(b, { resourceType: f.resourceType, accessType: f.accessType, priceMinor: f.accessType === "free" ? 0 : Math.round(parseFloat(f.price || "0") * 100), framework: f.framework, styling: f.styling, language: f.language, licenseId: f.licenseId || null, lemonProductId: f.lemonProductId || null, lemonVariantId: f.lemonVariantId || null });
    if (!res) { for (const k of Object.keys(b)) if (b[k] === null) delete b[k]; if (slugEdited && f.slug) b.slug = f.slug; } return b; };
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setR(null); setOk(false);
    const x = res ? await call("PATCH", `/api/admin/resources/${res.id}`, body()) : await call("POST", "/api/admin/resources", body()); setR(x);
    if (!x.ok) return setBusy(false);
    const id = x.data.resource.id as string;
    if (thumb) { const fd = new FormData(); fd.set("file", thumb); fd.set("alt", alt); const t = await upload("PUT", `/api/admin/resources/${id}/images/thumbnail`, fd); if (!t.ok) { setR(t); setBusy(false); await onSaved(id); return; } setThumb(null); }
    await onSaved(id); setBusy(false); setOk(true);
  }
  const priced = f.accessType !== "free";
  return (
    <div className="space-y-8">
      <form onSubmit={save} className="space-y-5">
        {locked && <Alert tone="warn" title="Published or archived">Fields that define what customers receive (type, access, price, license, framework, store ids) can only change while the resource is a draft.</Alert>}
        <div className="grid gap-5 md:grid-cols-2">
          <Field label="Title" htmlFor="title" error={fe.title}><Input id="title" required value={f.title} maxLength={120} onChange={(e) => { set("title", e.target.value); if (!slugEdited && !res) set("slug", slugify(e.target.value)); }} /></Field>
          <Field label="Slug" htmlFor="slug" hint={res ? "Rename with the API; old slugs redirect." : "Generated from the title. Edit if you want something else."} error={fe.slug}><Input id="slug" value={f.slug} disabled={!!res} onChange={(e) => { setSlugEdited(true); set("slug", slugify(e.target.value)); }} /></Field>
        </div>
        <Field label="Short description" htmlFor="short" hint="10 to 300 characters. Shown on cards." error={fe.shortDescription}><Input id="short" value={f.shortDescription} maxLength={300} onChange={(e) => set("shortDescription", e.target.value)} /></Field>
        <Field label="Full description" htmlFor="long" hint="At least 20 characters." error={fe.longDescription}><Textarea id="long" rows={6} value={f.longDescription} maxLength={20000} onChange={(e) => set("longDescription", e.target.value)} /></Field>
        <div className="grid gap-5 md:grid-cols-3">
          <Field label="Resource type" htmlFor="rt"><Select id="rt" value={f.resourceType} disabled={locked} onChange={(e) => set("resourceType", e.target.value)}>{RESOURCE_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
          <Field label="Access type" htmlFor="at" error={fe.accessType}><Select id="at" value={f.accessType} disabled={locked} onChange={(e) => set("accessType", e.target.value)}>{ACCESS_TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
          <Field label={`Price (USD)${f.accessType === "premium" ? ", optional" : ""}`} htmlFor="price" error={fe.priceMinor}><Input id="price" inputMode="decimal" value={f.price} disabled={locked || !priced} placeholder={priced ? "9.00" : "n/a"} onChange={(e) => set("price", e.target.value)} /></Field>
        </div>
        {priced && Number(f.price) > 0 && <div className="grid gap-5 md:grid-cols-2"><Field label="Lemon Squeezy product id" htmlFor="lp" hint="Required to publish a priced resource." error={fe.lemonProductId}><Input id="lp" value={f.lemonProductId} disabled={locked} onChange={(e) => set("lemonProductId", e.target.value)} /></Field><Field label="Lemon Squeezy variant id" htmlFor="lv" error={fe.lemonVariantId}><Input id="lv" value={f.lemonVariantId} disabled={locked} onChange={(e) => set("lemonVariantId", e.target.value)} /></Field></div>}
        <div className="grid gap-5 md:grid-cols-2">
          <Field label="Category" htmlFor="cat" error={fe.categoryId}><Select id="cat" value={f.categoryId} onChange={(e) => set("categoryId", e.target.value)}><option value="">Choose a category</option>{lk.cats.map((c: Any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="License" htmlFor="lic" hint="Choose an existing license. Licenses are immutable." error={fe.licenseId}><Select id="lic" value={f.licenseId} disabled={locked} onChange={(e) => set("licenseId", e.target.value)}><option value="">Choose a license</option>{lk.lics.map((l: Any) => <option key={l.id} value={l.id}>{l.title} v{l.version}</option>)}</Select></Field>
        </div>
        <fieldset><legend className="mb-1.5 text-sm font-medium">Tags</legend>{lk.tags.length === 0 ? <p className="text-sm text-zinc-500">No tags yet. Create some below.</p> : <div className="flex flex-wrap gap-2">{lk.tags.map((t: Any) => { const on = f.tagIds.includes(t.id); return <label key={t.id} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${on ? "border-emerald-400 text-emerald-300" : "border-zinc-700 text-zinc-400"}`}><input type="checkbox" className="sr-only" checked={on} onChange={() => set("tagIds", on ? f.tagIds.filter((x: string) => x !== t.id) : [...f.tagIds, t.id])} />{t.name}</label>; })}</div>}{fe.tagIds && <p role="alert" className="mt-1 text-xs text-red-400">{fe.tagIds}</p>}</fieldset>
        <div className="grid gap-5 md:grid-cols-3"><Field label="Framework" htmlFor="fw" error={fe.framework}><Input id="fw" value={f.framework} disabled={locked} onChange={(e) => set("framework", e.target.value)} /></Field><Field label="Styling" htmlFor="st" error={fe.styling}><Input id="st" value={f.styling} disabled={locked} onChange={(e) => set("styling", e.target.value)} /></Field><Field label="Language" htmlFor="lg" error={fe.language}><Input id="lg" value={f.language} disabled={locked} onChange={(e) => set("language", e.target.value)} /></Field></div>
        <div className="grid gap-5 md:grid-cols-3"><Field label="Demo URL" htmlFor="du" hint="https only" error={fe.demoUrl}><Input id="du" value={f.demoUrl} onChange={(e) => set("demoUrl", e.target.value)} /></Field><Field label="Figma URL" htmlFor="fu" error={fe.figmaUrl}><Input id="fu" value={f.figmaUrl} onChange={(e) => set("figmaUrl", e.target.value)} /></Field><Field label="GitHub URL" htmlFor="gu" error={fe.githubUrl}><Input id="gu" value={f.githubUrl} onChange={(e) => set("githubUrl", e.target.value)} /></Field></div>
        <div className="grid items-end gap-5 md:grid-cols-2"><Field label="Thumbnail" htmlFor="th" hint="PNG, JPEG or WebP up to 2 MB, checked by content."><input id="th" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setThumb(e.target.files?.[0] ?? null)} className="block w-full text-sm text-zinc-300 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-2 file:text-zinc-100" /></Field><Field label="Thumbnail alt text" htmlFor="alt"><Input id="alt" value={alt} maxLength={200} onChange={(e) => setAlt(e.target.value)} /></Field></div>
        <Problems r={r} />{ok && <Alert tone="success">Saved as a draft. Nothing is public yet.</Alert>}
        <div className="flex gap-3"><Button type="submit" disabled={busy}>{busy ? "Saving…" : res ? "Save changes" : "Save draft and continue"}</Button>{res && <Button type="button" variant="outline" onClick={onNext}>Next: package</Button>}</div>
      </form>
      {res && <MediaPanel res={res} />}
      <Taxonomy onChanged={reloadLookups} />
    </div>
  );
}

function MediaPanel({ res }: { res: Any }) {
  const [imgs, setImgs] = useState<Any[]>([]), [file, setFile] = useState<File | null>(null), [alt, setAlt] = useState(""), [html, setHtml] = useState(""), [msg, setMsg] = useState<ClientResult | null>(null), [saved, setSaved] = useState("");
  const load = useCallback(async () => { const r = await call("GET", `/api/admin/resources/${res.id}/images`); setImgs(r.data?.items ?? []); }, [res.id]);
  useEffect(() => { load(); }, [load]);
  return (
    <Card className="space-y-5 p-5"><h2 className="font-medium">Gallery and live preview</h2>
      <div><p className="mb-2 text-sm text-zinc-400">{imgs.filter((i) => i.kind === "gallery").length} of 8 gallery images{imgs.some((i) => i.kind === "thumbnail") ? ", thumbnail set" : ", no thumbnail yet"}.</p>
        <ul className="mb-3 space-y-1 text-sm">{imgs.map((i) => <li key={i.id} className="flex items-center justify-between gap-3"><span>{i.kind} <span className="text-zinc-500">{i.alt} · {bytes(i.byte_size)}</span></span><button type="button" className="text-red-300 hover:underline" onClick={async () => { await call("DELETE", `/api/admin/resources/${res.id}/images/${i.id}`); load(); }}>Remove</button></li>)}</ul>
        <div className="flex flex-wrap items-end gap-3"><input aria-label="Gallery image" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm text-zinc-300" /><Input aria-label="Alt text" className="max-w-xs" placeholder="Alt text" value={alt} onChange={(e) => setAlt(e.target.value)} />
          <Button type="button" variant="outline" disabled={!file} onClick={async () => { const fd = new FormData(); fd.set("file", file!); fd.set("alt", alt); const r = await upload("POST", `/api/admin/resources/${res.id}/images`, fd); setMsg(r); if (r.ok) { setFile(null); setAlt(""); load(); } }}>Add image</Button></div></div>
      <div><Field label="Live preview HTML (optional)" htmlFor="ph" hint="Runs in a sandboxed frame on a separate origin. No network access, cookies or storage."><Textarea id="ph" rows={5} className="font-mono text-xs" value={html} onChange={(e) => setHtml(e.target.value)} /></Field>
        <Button type="button" variant="outline" className="mt-2" disabled={!html.trim()} onClick={async () => { const r = await call("PUT", `/api/admin/resources/${res.id}/preview`, { html }); setMsg(r); setSaved(r.ok ? "Preview saved." : ""); }}>Save preview</Button>{saved && <span className="ml-3 text-sm text-emerald-300">{saved}</span>}</div>
      <Problems r={msg} />
    </Card>
  );
}

function Taxonomy({ onChanged }: { onChanged: () => void }) {
  const [msg, setMsg] = useState<ClientResult | null>(null), [done, setDone] = useState("");
  const submit = (path: string, label: string, build: (f: FormData) => unknown) => async (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget, r = await call("POST", path, build(new FormData(form))); setMsg(r); setDone(r.ok ? `${label} created.` : ""); if (r.ok) { form.reset(); onChanged(); } };
  return (
    <details className="rounded-xl border border-zinc-800 p-5"><summary className="cursor-pointer font-medium">Categories, tags and licenses</summary>
      <div className="mt-5 grid gap-8 lg:grid-cols-3">
        <form onSubmit={submit("/api/admin/categories", "Category", (f) => ({ slug: f.get("slug"), name: f.get("name") }))} className="space-y-3"><h3 className="text-sm font-medium">New category</h3><Input name="slug" placeholder="slug (authentication)" required /><Input name="name" placeholder="Name" required /><Button type="submit" variant="outline">Add category</Button></form>
        <form onSubmit={submit("/api/admin/tags", "Tag", (f) => ({ slug: f.get("slug"), name: f.get("name") }))} className="space-y-3"><h3 className="text-sm font-medium">New tag</h3><Input name="slug" placeholder="slug (glassmorphism)" required /><Input name="name" placeholder="Name" required /><Button type="submit" variant="outline">Add tag</Button></form>
        <form onSubmit={submit("/api/admin/licenses", "License", (f) => ({ licenseType: f.get("licenseType"), version: f.get("version"), title: f.get("title"), bodyMarkdown: f.get("body"), allowsPersonal: f.get("personal") === "on", allowsCommercial: f.get("commercial") === "on", allowsClientProjects: f.get("client") === "on", allowsRedistribution: f.get("redistribution") === "on", allowsResale: f.get("resale") === "on", allowsWhiteLabel: f.get("white") === "on" }))} className="space-y-3">
          <h3 className="text-sm font-medium">New license (immutable)</h3><Input name="licenseType" placeholder="type (commercial)" required /><Input name="version" placeholder="version (1.0)" required /><Input name="title" placeholder="Title" required /><Textarea name="body" placeholder="Full license text (20+ characters)" required />
          <div className="grid grid-cols-2 gap-1 text-xs text-zinc-300">{[["personal", "Personal", true], ["commercial", "Commercial", true], ["client", "Client projects", false], ["redistribution", "Redistribution", false], ["resale", "Resale", false], ["white", "White label", false]].map(([n, l, d]) => <label key={n as string} className="flex gap-2"><input type="checkbox" name={n as string} defaultChecked={d as boolean} />{l}</label>)}</div><Button type="submit" variant="outline">Add license</Button></form>
      </div>
      <div className="mt-4"><Problems r={msg} />{done && <Alert tone="success">{done}</Alert>}</div>
    </details>
  );
}

function UploadStep({ rid, res, lk, versionId, setVersionId, reload, onNext }: { rid: string; res: Any; lk: Any; versionId: string; setVersionId: (v: string) => void; reload: () => Promise<Any>; onNext: () => void }) {
  const [version, setVersion] = useState("1.0.0"), [licenseId, setLicenseId] = useState(""), [notes, setNotes] = useState(""), [file, setFile] = useState<File | null>(null), [pct, setPct] = useState(0), [phase, setPhase] = useState<"idle" | "uploading" | "validating" | "done" | "failed">("idle"), [r, setR] = useState<ClientResult | null>(null);
  useEffect(() => { if (res?.licenseId && !licenseId) setLicenseId(res.licenseId); }, [res?.licenseId, licenseId]);
  const tooBig = !!file && file.size > 50 * 1024 * 1024;
  async function send(e: React.FormEvent) {
    e.preventDefault(); if (!file) return; setPhase("uploading"); setPct(0); setR(null);
    const fd = new FormData(); fd.set("version", version); fd.set("licenseId", licenseId); fd.set("releaseNotes", notes); fd.set("file", file);
    const x = await upload("POST", `/api/admin/resources/${rid}/versions`, fd, (p) => { setPct(p); if (p >= 100) setPhase("validating"); }); setR(x);
    if (x.ok) { setPhase("done"); setVersionId(x.data.versionId); await reload(); } else setPhase("failed");
  }
  return (
    <div className="space-y-8">
      <form onSubmit={send} className="space-y-5">
        <div className="grid gap-5 md:grid-cols-3"><Field label="Version" htmlFor="v" hint="Like 1.0.0. Must match manifest.json."><Input id="v" required value={version} onChange={(e) => setVersion(e.target.value)} /></Field>
          <Field label="License for this version" htmlFor="vl" hint="Should match the resource license; a difference needs explicit confirmation when publishing."><Select id="vl" required value={licenseId} onChange={(e) => setLicenseId(e.target.value)}><option value="">Choose a license</option>{lk.lics.map((l: Any) => <option key={l.id} value={l.id}>{l.title} v{l.version}</option>)}</Select></Field>
          <Field label="Release notes" htmlFor="rn"><Input id="rn" value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)} /></Field></div>
        <Field label="Resource package (.zip)" htmlFor="zip" hint="Must contain manifest.json, README.md, LICENSE.md and THIRD_PARTY_ASSETS.md at the root. PROVENANCE.md is recommended."><input id="zip" type="file" accept=".zip,application/zip" required onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPhase("idle"); setR(null); }} className="block w-full text-sm text-zinc-300 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-2 file:text-zinc-100" /></Field>
        {file && <p className="text-sm text-zinc-400"><span className="font-mono">{file.name}</span> · {bytes(file.size)}{tooBig && <span className="text-red-400"> · larger than the 50 MB limit</span>}</p>}
        {(phase === "uploading" || phase === "validating") && <div role="status" aria-live="polite"><div className="h-2 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-emerald-400 transition-all" style={{ width: `${phase === "validating" ? 100 : pct}%` }} /></div><p className="mt-2 text-sm text-zinc-400">{phase === "uploading" ? `Uploading… ${pct}%` : "Upload complete. Validating the package on the server…"}</p></div>}
        {phase === "done" && <Alert tone="success" title="Package accepted">It passed validation and is saved as a draft version. Continue to provenance.</Alert>}
        {phase === "failed" && <><Problems r={r} /><Button type="button" variant="outline" onClick={() => { setFile(null); setPhase("idle"); setR(null); (document.getElementById("zip") as HTMLInputElement).value = ""; }}>Choose a different file</Button></>}
        <div className="flex gap-3"><Button type="submit" disabled={!file || tooBig || !licenseId || phase === "uploading" || phase === "validating"}>Upload and validate</Button>{(phase === "done" || (res?.versions?.length ?? 0) > 0) && <Button type="button" variant="outline" onClick={onNext}>Next: provenance</Button>}</div>
      </form>
      <section aria-labelledby="vs"><h2 id="vs" className="mb-3 font-medium">Versions of this resource</h2>
        {(res?.versions ?? []).length === 0 ? <p className="text-sm text-zinc-400">No versions uploaded yet.</p> : <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">{res.versions.map((v: Any) => <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"><label className="flex items-center gap-3"><input type="radio" name="sel" checked={versionId === v.id} onChange={() => setVersionId(v.id)} /><span className="font-mono">v{v.version}</span><Badge tone={v.lifecycle === "published" ? "good" : v.lifecycle === "validated" ? "warn" : "neutral"}>{v.lifecycle}</Badge><span className="text-zinc-500">provenance: {v.provenanceState} · {bytes(v.fileSize)}</span></label><span className="text-zinc-500">{v.createdBy} · {new Date(v.createdAt).toLocaleDateString()}</span></li>)}</ul>}</section>
    </div>
  );
}

function ProvenanceStep({ versionId, versions, setVersionId, reload, onNext }: { versionId: string; versions: Any[]; setVersionId: (v: string) => void; reload: () => Promise<Any>; onNext: () => void }) {
  const blank = { origin: "ai_assisted_original", humanReviewed: false, humanRefined: false, thirdPartyLicenseVerified: false, thirdPartyAssets: [] as Any[], checklist: Object.fromEntries(PROVENANCE_CHECKLIST_KEYS.map((k) => [k, false])) as Record<string, boolean> };
  const [p, setP] = useState<Any>(blank), [state, setState] = useState("none"), [amends, setAmends] = useState<Any[]>([]), [r, setR] = useState<ClientResult | null>(null), [note, setNote] = useState(""), [reason, setReason] = useState("");
  const load = useCallback(async () => { if (!versionId) return; const x = await call("GET", `/api/admin/versions/${versionId}/provenance`); if (!x.ok) { setState("none"); setP(blank); setAmends([]); return; } const v = x.data.provenance; setState(v.state); setAmends(x.data.amendments);
    setP({ origin: v.origin, humanReviewed: v.human_reviewed, humanRefined: v.human_refined, thirdPartyLicenseVerified: v.third_party_license_verified, thirdPartyAssets: v.third_party_assets.map((a: Any) => ({ asset: a.asset, source: a.source, license: a.license, licenseUrl: a.licenseUrl, redistributionAllowed: a.redistributionAllowed, modificationAllowed: a.modificationAllowed })), checklist: { ...blank.checklist, ...v.checklist } }); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionId]);
  useEffect(() => { load(); }, [load]);
  const editable = state === "none" || state === "draft", step = async (path: string, body: Any = {}, m = "POST") => { const x = await call(m, `/api/admin/versions/${versionId}/provenance${path}`, body); setR(x); if (x.ok) { await load(); await reload(); } return x; };
  if (!versionId) return <Alert tone="info">Upload a package first. Provenance is recorded per version.</Alert>;
  const asset = (i: number, k: string, v: Any) => setP({ ...p, thirdPartyAssets: p.thirdPartyAssets.map((a: Any, j: number) => (j === i ? { ...a, [k]: v } : a)) });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3"><Select aria-label="Version" className="max-w-xs" value={versionId} onChange={(e) => setVersionId(e.target.value)}>{versions.map((v) => <option key={v.id} value={v.id}>v{v.version} ({v.lifecycle})</option>)}</Select><Badge tone={state === "approved" ? "good" : state === "none" ? "neutral" : "warn"}>provenance: {state}</Badge></div>
      <Alert tone="info">Nothing is pre-filled or assumed. Tick each statement only if it is true; the server refuses approval until all of them are confirmed.</Alert>
      <fieldset disabled={!editable} className="space-y-5">
        <Field label="Origin" htmlFor="o"><Select id="o" value={p.origin} onChange={(e) => setP({ ...p, origin: e.target.value })}><option value="ai_assisted_original">AI-assisted original work</option><option value="human_original">Human-created original work</option></Select></Field>
        <div className="space-y-2 text-sm">{[["humanReviewed", "A human reviewed the whole resource."], ["humanRefined", "A human substantially refined it (layout, interaction, code, documentation)."], ["thirdPartyLicenseVerified", "Every third-party license was verified for redistribution."]].map(([k, l]) => <label key={k} className="flex gap-2"><input type="checkbox" checked={!!p[k as string]} onChange={(e) => setP({ ...p, [k as string]: e.target.checked })} />{l}</label>)}</div>
        <div><h3 className="mb-2 text-sm font-medium">Third-party assets and attributions</h3>{p.thirdPartyAssets.length === 0 && <p className="mb-2 text-sm text-zinc-500">None declared. Add a row for every font, icon, image, library or snippet you did not create. If a license is unclear, remove the asset.</p>}
          {p.thirdPartyAssets.map((a: Any, i: number) => <div key={i} className="mb-3 grid gap-2 rounded-lg border border-zinc-800 p-3 md:grid-cols-5"><Input aria-label="Asset" placeholder="Asset" value={a.asset} onChange={(e) => asset(i, "asset", e.target.value)} /><Input aria-label="Source" placeholder="Source" value={a.source} onChange={(e) => asset(i, "source", e.target.value)} /><Input aria-label="License" placeholder="License (MIT)" value={a.license} onChange={(e) => asset(i, "license", e.target.value)} /><Input aria-label="License URL" placeholder="https://license-url" value={a.licenseUrl} onChange={(e) => asset(i, "licenseUrl", e.target.value)} /><div className="flex items-center justify-between gap-2 text-xs"><label className="flex gap-1"><input type="checkbox" checked={a.redistributionAllowed} onChange={(e) => asset(i, "redistributionAllowed", e.target.checked)} />redistribute</label><label className="flex gap-1"><input type="checkbox" checked={a.modificationAllowed} onChange={(e) => asset(i, "modificationAllowed", e.target.checked)} />modify</label><button type="button" className="text-red-300" onClick={() => setP({ ...p, thirdPartyAssets: p.thirdPartyAssets.filter((_: Any, j: number) => j !== i) })}>Remove</button></div></div>)}
          <Button type="button" variant="outline" onClick={() => setP({ ...p, thirdPartyAssets: [...p.thirdPartyAssets, { asset: "", source: "", license: "", licenseUrl: "", redistributionAllowed: false, modificationAllowed: false }] })}>Add third-party asset</Button></div>
        <fieldset className="space-y-2 text-sm"><legend className="mb-2 font-medium">Publishing confirmations</legend>{PROVENANCE_CHECKLIST_KEYS.map((k) => <label key={k} className="flex gap-2"><input type="checkbox" checked={!!p.checklist[k]} onChange={(e) => setP({ ...p, checklist: { ...p.checklist, [k]: e.target.checked } })} />{CHECKS[k]}</label>)}</fieldset>
      </fieldset>
      <Problems r={r} />{r?.ok && <Alert tone="success">Done.</Alert>}
      <div className="flex flex-wrap gap-3">
        {editable && <Button type="button" onClick={() => step("", p, "PUT")}>Save provenance draft</Button>}
        {state === "draft" && <Button type="button" variant="outline" onClick={() => step("/review")}>Mark as reviewed</Button>}
        {state === "reviewed" && <><Button type="button" onClick={() => step("/approve")}>Approve provenance</Button><Button type="button" variant="outline" onClick={() => step("/send-back")}>Send back to draft</Button></>}
        {state !== "none" && <Button type="button" variant="outline" onClick={onNext}>Next: review</Button>}
      </div>
      {state === "approved" && <Card className="space-y-3 p-5"><h3 className="font-medium">Approved records are immutable</h3><p className="text-sm text-zinc-400">To correct something, record an audited amendment. The original approval stays as it was.</p>
        <Textarea aria-label="Reason" placeholder="Reason (10+ characters)" value={reason} onChange={(e) => setReason(e.target.value)} /><Textarea aria-label="What changed" placeholder="What changed" value={note} onChange={(e) => setNote(e.target.value)} /><Button type="button" variant="outline" disabled={reason.length < 10 || !note.trim()} onClick={async () => { await step("/amendments", { reason, changes: { note } }); setReason(""); setNote(""); }}>Record amendment</Button>
        {amends.length > 0 && <ul className="space-y-1 text-sm text-zinc-400">{amends.map((a) => <li key={a.id}>{new Date(a.created_at).toLocaleString()}: {a.reason}</li>)}</ul>}</Card>}
    </div>
  );
}

function useCheck(rid: string, versionId: string, accept: boolean) {
  const [c, setC] = useState<Any>(null), [err, setErr] = useState(""), [n, setN] = useState(0);
  useEffect(() => { let live = true; if (!versionId) return; call("GET", `/api/admin/resources/${rid}/publish-check?versionId=${versionId}${accept ? "&acceptLicenseChange=true" : ""}`).then((x) => { if (!live) return; x.ok ? (setC(x.data), setErr("")) : setErr(x.error?.message ?? "Could not run the checks."); }); return () => { live = false; }; }, [rid, versionId, accept, n]);
  return { c, err, refresh: () => setN((x) => x + 1) };
}
function Checks({ c }: { c: Any }) { return c ? <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">{c.items.map((i: Any) => <li key={i.key} className="flex items-start gap-3 px-4 py-2.5 text-sm"><span aria-hidden className={i.ok ? "text-emerald-400" : "text-red-400"}>{i.ok ? "✓" : "✕"}</span><span><span className="font-mono text-xs text-zinc-400">{i.key}</span>{!i.ok && <span className="ml-2 text-red-300">{i.message}</span>}<span className="sr-only">{i.ok ? "passed" : "failed"}</span></span></li>)}</ul> : null; }

function ReviewStep({ rid, res, versionId, lk, onNext }: { rid: string; res: Any; versionId: string; lk: Any; onNext: () => void }) {
  const { c, err } = useCheck(rid, versionId, false), v = res?.versions.find((x: Any) => x.id === versionId), lic = lk.lics.find((l: Any) => l.id === res?.licenseId), vlic = lk.lics.find((l: Any) => l.id === v?.licenseId);
  if (!res) return null; if (!versionId) return <Alert tone="info">Upload a package to review it.</Alert>;
  return (
    <div className="space-y-6">
      <Card className="p-5"><dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">{([["Title", res.title], ["Slug", `/resources/${res.slug}`], ["Type", res.resourceType], ["Access", `${res.accessType}${res.priceMinor ? ` · ${money(res.priceMinor)}` : ""}`], ["Resource license", lic ? `${lic.title} v${lic.version}` : "none"], ["Version license", vlic ? `${vlic.title} v${vlic.version}` : "none"],
        ["Version", v ? `v${v.version} (${v.lifecycle})` : "none"], ["Package", v ? `${bytes(v.fileSize)} · sha256 ${v.checksumSha256.slice(0, 12)}…` : ""], ["Validation", v?.validationOk ? "passed" : "failed"], ["Provenance", v?.provenanceState ?? "none"], ["Uploaded by", v ? `${v.createdBy}, ${new Date(v.createdAt).toLocaleString()}` : ""], ["Category / tags", `${res.categoryId ? "set" : "missing"} / ${res.tags.map((t: Any) => t.name).join(", ") || "none"}`]] as const).map(([k, x]) => <div key={k}><dt className="text-zinc-500">{k}</dt><dd className="mt-0.5 break-words">{x}</dd></div>)}</dl>
        {v?.warnings?.length > 0 && <div className="mt-4"><Alert tone="warn">{v.warnings.join(" ")}</Alert></div>}</Card>
      <section aria-labelledby="pr"><h2 id="pr" className="mb-3 font-medium">Publication readiness</h2>{err ? <Alert tone="error">{err}</Alert> : c ? <><div className="mb-3"><Badge tone={c.ok ? "good" : "warn"}>{c.ok ? "Ready to publish" : "Not ready: fix the items marked ✕"}</Badge></div><Checks c={c} /></> : <p className="text-sm text-zinc-400">Checking…</p>}</section>
      <Button onClick={onNext}>Next: publish</Button>
    </div>
  );
}

function PublishStep({ rid, res, versionId, reload }: { rid: string; res: Any; versionId: string; reload: () => Promise<Any> }) {
  const router = useRouter2(), [accept, setAccept] = useState(false), { c, err, refresh } = useCheck(rid, versionId, accept), [r, setR] = useState<ClientResult | null>(null), [busy, setBusy] = useState(false);
  const licenseBlocked = c && !c.ok && c.items.some((i: Any) => i.key === "license_consistency" && !i.ok), already = res?.versions.find((v: Any) => v.id === versionId)?.lifecycle === "published" && res.status === "published";
  if (!versionId) return <Alert tone="info">Upload and approve a package before publishing.</Alert>;
  return (
    <div className="space-y-6">
      <Card className="space-y-3 p-5"><h2 className="font-medium">Save as draft</h2><p className="text-sm text-zinc-400">Everything is already saved as a draft. A new upload is never public until you publish it here.</p><Button variant="outline" onClick={() => router.push("/admin/resources")}>Done, keep as draft</Button></Card>
      <Card className="space-y-4 p-5"><h2 className="font-medium">Publish</h2>
        {err ? <Alert tone="error">{err}</Alert> : c ? <Checks c={c} /> : <p className="text-sm text-zinc-400">Checking…</p>}
        {licenseBlocked && <label className="flex gap-2 text-sm text-amber-200"><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />I confirm changing the license advertised for this resource to this version&apos;s license. New buyers get the new terms; existing buyers keep theirs.</label>}
        <Problems r={r} />{r?.ok && <Alert tone="success" title="Published">The resource is now public. <Link className="underline" href={`/resources/${res.slug}`}>View it</Link>.</Alert>}
        <Button disabled={busy || !c?.ok || already} onClick={async () => { setBusy(true); const x = await call("POST", `/api/admin/resources/${rid}/publish`, { versionId, ...(accept ? { acceptLicenseChange: true } : {}) }); setR(x); setBusy(false); await reload(); refresh(); }}>{already ? "Already published" : busy ? "Publishing…" : "Publish this version"}</Button>
        <p className="text-xs text-zinc-500">The server re-checks every condition inside the publishing transaction, so the result here is authoritative, not this list.</p></Card>
    </div>
  );
}
import { useRouter as useRouter2 } from "next/navigation";
