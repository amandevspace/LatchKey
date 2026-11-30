import type { z } from "zod";
import type { AccessState, catalogQuerySchema } from "@latchkey/shared";
import { AppError } from "../errors.js";
import type { Db } from "../db.js";
import type { Config } from "../config.js";
import { factsOf, loadAccess } from "./access.js";

type Q = z.infer<typeof catalogQuerySchema>;
type User = { id: string; role: "user" | "admin" } | null;
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
const card = (r: any) => ({ id: r.id, slug: r.slug, title: r.title, shortDescription: r.short_description, resourceType: r.resource_type, accessType: r.access_type,
  priceMinor: r.price_minor, currency: r.currency, framework: r.framework, styling: r.styling, language: r.language, thumbnailUrl: r.thumb_path ?? r.thumbnail_url, featured: r.featured,
  publishedAt: r.published_at, category: r.cat_slug ? { slug: r.cat_slug, name: r.cat_name } : null, tags: r.tags, latestVersion: r.latest_version });

/** Public catalog. Never returns code, preview HTML, storage keys or anything that is only for entitled users. */
export async function listPublic(db: Db, q: Q) {
  const w = ["r.status = 'published'"], p: unknown[] = [], add = (sql: string, ...v: unknown[]) => { let i = p.length; w.push(sql.replace(/\?/g, () => `$${++i}`)); p.push(...v); };
  if (q.q) add("(to_tsvector('simple', r.title || ' ' || r.short_description) @@ websearch_to_tsquery('simple', ?) or r.title ilike ? or exists (select 1 from resource_tags rt join tags t on t.id = rt.tag_id where rt.resource_id = r.id and t.name ilike ?))", q.q, like(q.q), like(q.q));
  if (q.category) add("c.slug = ?", q.category);
  if (q.tag) add("exists (select 1 from resource_tags rt join tags t on t.id = rt.tag_id where rt.resource_id = r.id and t.slug = ?)", q.tag);
  if (q.type) add("r.resource_type = ?", q.type); if (q.access) add("r.access_type = ?", q.access); if (q.framework) add("r.framework = ?", q.framework); if (q.featured) add("r.featured");
  const where = w.join(" and "), from = "from resources r left join categories c on c.id = r.category_id";
  const total = (await db.query(`select count(*)::int n ${from} where ${where}`, p)).rows[0].n as number;
  const order = q.sort === "title" ? "lower(r.title), r.id" : "r.featured desc, r.published_at desc, r.id";
  const rows = (await db.query(`select r.*, c.slug cat_slug, c.name cat_name,
      (select coalesce(json_agg(json_build_object('slug', t.slug, 'name', t.name) order by t.slug), '[]'::json) from resource_tags rt join tags t on t.id = rt.tag_id where rt.resource_id = r.id) tags,
      (select v.version from version_states vs join resource_versions v on v.id = vs.version_id where v.resource_id = r.id and vs.state = 'published' order by vs.published_at desc limit 1) latest_version,
      (select '/api/resources/' || r.slug || '/images/' || i.id from resource_images i where i.resource_id = r.id and i.kind = 'thumbnail') thumb_path
    ${from} where ${where} order by ${order} limit $${p.length + 1} offset $${p.length + 2}`, [...p, q.limit, (q.page - 1) * q.limit])).rows;
  return { items: rows.map(card), page: q.page, limit: q.limit, total, hasNext: q.page * q.limit < total };
}
export const listCategories = async (db: Db) => (await db.query(`select c.slug, c.name, c.description, count(r.id)::int count from categories c
  left join resources r on r.category_id = c.id and r.status = 'published' group by c.id order by c.name`)).rows;
export const listTags = async (db: Db) => (await db.query(`select t.slug, t.name, count(r.id)::int count from tags t
  join resource_tags rt on rt.tag_id = t.id join resources r on r.id = rt.resource_id and r.status = 'published' group by t.id order by t.name`)).rows;

/**
 * Slug policy: the current slug serves the resource; any slug it ever had redirects (308) to the current one while the
 * resource is public; archived or draft resources are 404 for everyone except buyers and admins, and their slugs stay reserved.
 */
export async function getDetail(db: Db, cfg: Config, slug: string, user: User): Promise<{ redirectSlug: string } | { resource: any; access: AccessState }> {
  let r = (await db.query("select * from resources where slug=$1", [slug])).rows[0];
  if (!r) {
    const h = (await db.query("select r.slug, r.status from resource_slug_history h join resources r on r.id = h.resource_id where h.slug=$1", [slug])).rows[0];
    if (h?.status === "published") return { redirectSlug: h.slug };
    throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
  }
  const access = await loadAccess(db, factsOf(r), user);
  if (r.status !== "published" && access.state !== "purchased" && access.state !== "admin") throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
  const [cat, tags, versions, lic, prev, imgs] = await Promise.all([
    r.category_id ? db.query("select slug, name from categories where id=$1", [r.category_id]) : { rows: [] as any[] },
    db.query("select t.slug, t.name from resource_tags rt join tags t on t.id = rt.tag_id where rt.resource_id=$1 order by t.slug", [r.id]),
    db.query(`select v.id, v.version, v.release_notes, v.file_size, vs.published_at, v.license_id from resource_versions v join version_states vs on vs.version_id = v.id
      where v.resource_id=$1 and vs.state = 'published' order by vs.published_at desc, v.created_at desc`, [r.id]),
    db.query("select id, license_type, version, title, allows_personal, allows_commercial, allows_client_projects, allows_redistribution, allows_resale, allows_white_label from licenses where id = coalesce((select v.license_id from resource_versions v join version_states vs on vs.version_id = v.id where v.resource_id=$1 and vs.state='published' order by vs.published_at desc limit 1), $2)", [r.id, r.license_id]),
    db.query("select 1 from resource_previews where resource_id=$1", [r.id]),
    db.query("select id, kind, alt from resource_images where resource_id=$1 order by kind desc, position", [r.id]),
  ]);
  const l = lic.rows[0];
  const owned = access.state === "purchased" ? (await db.query("select license_type, license_version, title, terms from license_snapshots where id=$1", [access.licenseSnapshotId])).rows[0] : null;
  // Code is shown only when it cannot be obtained without access. Premium unlocked-by-ad code stays hidden until download (BR-006, Phase 5).
  const codeVisible = access.state === "free" || access.state === "purchased" || access.state === "admin";
  return { access, resource: { ...card({ ...r, thumb_path: imgs.rows.find((i: any) => i.kind === "thumbnail") ? `/api/resources/${r.slug}/images/${imgs.rows.find((i: any) => i.kind === "thumbnail").id}` : null, cat_slug: cat.rows[0]?.slug, cat_name: cat.rows[0]?.name, tags: tags.rows, latest_version: versions.rows[0]?.version ?? null }),
    images: imgs.rows.map((i: any) => ({ id: i.id, kind: i.kind, alt: i.alt, url: `/api/resources/${r.slug}/images/${i.id}` })),
    status: r.status, longDescription: r.long_description, demoUrl: r.demo_url, figmaUrl: r.figma_url, githubUrl: r.github_url, dependencies: r.dependencies, responsive: r.responsive, darkMode: r.dark_mode,
    accessibilityStatus: r.accessibility_status, codePreview: codeVisible ? r.code_preview : null,
    previewUrl: prev.rowCount && r.status === "published" ? `${cfg.previewOrigin}/preview/${r.slug}` : null,
    license: l ? { type: l.license_type, version: l.version, title: l.title, terms: { personal: l.allows_personal, commercial: l.allows_commercial, clientProjects: l.allows_client_projects, redistribution: l.allows_redistribution, resale: l.allows_resale, whiteLabel: l.allows_white_label } } : null,
    purchasedLicense: owned ? { type: owned.license_type, version: owned.license_version, title: owned.title, terms: owned.terms } : null,
    versions: versions.rows.map((v: any) => ({ id: v.id, version: v.version, releaseNotes: v.release_notes, fileSize: Number(v.file_size), publishedAt: v.published_at })) } };
}

export async function adminDetail(db: Db, id: string) {
  const r = (await db.query("select * from resources where id=$1", [id])).rows[0];
  if (!r) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
  const [tags, versions, prev, slugs] = await Promise.all([
    db.query("select t.id, t.slug, t.name from resource_tags rt join tags t on t.id = rt.tag_id where rt.resource_id=$1 order by t.slug", [id]),
    db.query(`select v.id, v.version, v.release_notes, v.file_size, v.checksum_sha256, v.created_at, v.license_id, v.validation_report, vs.state, vs.published_at, p.state provenance_state, p.id provenance_id,
      cu.name created_by_name, pu.name published_by_name, ru.name reviewed_by_name, au.name approved_by_name
      from resource_versions v join version_states vs on vs.version_id = v.id left join resource_provenance p on p.version_id = v.id left join users cu on cu.id = v.created_by left join users pu on pu.id = vs.published_by
      left join users ru on ru.id = p.reviewed_by left join users au on au.id = p.approved_by where v.resource_id=$1 order by v.created_at desc`, [id]),
    db.query("select html_sha256, updated_at from resource_previews where resource_id=$1", [id]), db.query("select slug from resource_slug_history where resource_id=$1 order by created_at", [id]),
  ]);
  const arch = (await db.query("select u.name, l.created_at from admin_audit_logs l join users u on u.id = l.admin_id where l.entity_id = $1 and l.action = 'resource.archive' order by l.id desc limit 1", [id])).rows[0];
  return { archivedBy: r.status === "archived" && arch ? { name: arch.name, at: arch.created_at } : null, id: r.id, slug: r.slug, previousSlugs: slugs.rows.map((x: any) => x.slug).filter((s: string) => s !== r.slug), status: r.status, title: r.title, shortDescription: r.short_description, longDescription: r.long_description,
    resourceType: r.resource_type, accessType: r.access_type, priceMinor: r.price_minor, currency: r.currency, framework: r.framework, styling: r.styling, language: r.language, categoryId: r.category_id, licenseId: r.license_id,
    lemonProductId: r.lemon_product_id, lemonVariantId: r.lemon_variant_id, featured: r.featured, publishedAt: r.published_at, tags: tags.rows, hasPreview: !!prev.rowCount,
    versions: versions.rows.map((v: any) => ({ id: v.id, version: v.version, state: v.state, publishedAt: v.published_at, releaseNotes: v.release_notes, fileSize: Number(v.file_size), checksumSha256: v.checksum_sha256, licenseId: v.license_id, provenanceState: v.provenance_state ?? "none", validationOk: v.validation_report?.ok === true,
      lifecycle: v.state === "published" ? "published" : v.validation_report?.ok === true ? "validated" : "draft", createdAt: v.created_at, createdBy: v.created_by_name, publishedBy: v.published_by_name, reviewedBy: v.reviewed_by_name, approvedBy: v.approved_by_name, warnings: v.validation_report?.warnings ?? [] })) };
}
