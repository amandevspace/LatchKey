import type { MetadataRoute } from "next";
export const dynamic = "force-dynamic";
const API = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
/** Real, published resources only. Nothing from the layout-demo page or any placeholder is ever listed. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000", out: MetadataRoute.Sitemap = ["", "/resources", "/pricing"].map((p) => ({ url: `${base}${p}` }));
  try { for (let page = 1; page <= 200; page++) { const j = await (await fetch(`${API}/api/resources?limit=48&page=${page}`, { cache: "no-store" })).json(); for (const r of j.items ?? []) out.push({ url: `${base}/resources/${r.slug}`, lastModified: r.publishedAt ?? undefined }); if (!j.hasNext) break; } } catch { /* API unavailable: list static pages only */ }
  return out;
}
