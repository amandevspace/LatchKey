import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { Container } from "@/components/ui/ui";
import { AccessPanel } from "@/components/resources/AccessPanel";
import { ResourceDetails } from "@/components/resources/ResourceDetails";
import { api } from "@/lib/server";
import type { AccessState, Detail, Integrations } from "@/lib/types";

type Res = { resource: Detail; access: AccessState };
async function load(slug: string) {
  const r = await api<Res>(`/api/resources/${encodeURIComponent(slug)}`);
  if (r.status === 404 || r.status === 400) notFound();
  if (r.ok) { // r.url is a relative path when the API was unreachable, so it is only parsed for successful responses
    let final: string | undefined; try { final = new URL(r.url).pathname.split("/").pop(); } catch { /* not an absolute URL: nothing to compare */ }
    if (final && final !== slug) permanentRedirect(`/resources/${final}`); // the API followed a renamed-slug redirect: send visitors and crawlers to the canonical URL
  }
  return r;
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params, r = await api<Res>(`/api/resources/${encodeURIComponent(slug)}`);
  if (!r.ok) return { title: "Resource" };
  const d = r.data.resource, base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  return { title: d.title, description: d.shortDescription, alternates: { canonical: `/resources/${d.slug}` }, robots: d.status === "published" ? undefined : { index: false },
    openGraph: { title: d.title, description: d.shortDescription, url: `/resources/${d.slug}`, type: "website", ...(d.thumbnailUrl ? { images: [`${base}${d.thumbnailUrl}`] } : {}) } };
}
export default async function ResourcePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params, r = await load(slug);
  if (!r.ok) return <Container className="py-24 text-center"><h1 className="text-2xl font-semibold">Resource unavailable</h1><p className="mt-2 text-zinc-400">We could not load this resource. Please try again shortly.</p></Container>;
  const integ = await api<Integrations>("/api/integrations/status");
  return (
    <Container className="py-10">
      <div className="grid gap-10 lg:grid-cols-[1fr_340px]"><ResourceDetails r={r.data.resource} /><AccessPanel r={r.data.resource} access={r.data.access} integrations={integ.ok ? integ.data : null} next={`/resources/${r.data.resource.slug}`} /></div>
    </Container>
  );
}
