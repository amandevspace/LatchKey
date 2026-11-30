import type pg from "pg";
import type { z } from "zod";
import { STRUCTURAL_FIELDS, type createResourceSchema, type updateResourceSchema, type licenseSchema, type categorySchema, type categoryUpdateSchema, type tagSchema } from "@latchkey/shared";
import crypto from "node:crypto";
import { AppError } from "../errors.js";
import { withTx, type Db } from "../db.js";
import { audit, type Actor, type Services } from "../deps.js";

type Create = z.infer<typeof createResourceSchema>; type Update = z.infer<typeof updateResourceSchema>;
const COLS: Record<string, string> = { title: "title", shortDescription: "short_description", longDescription: "long_description", resourceType: "resource_type", accessType: "access_type",
  priceMinor: "price_minor", currency: "currency", framework: "framework", styling: "styling", language: "language", categoryId: "category_id", licenseId: "license_id", dependencies: "dependencies",
  demoUrl: "demo_url", figmaUrl: "figma_url", githubUrl: "github_url", thumbnailUrl: "thumbnail_url", responsive: "responsive", darkMode: "dark_mode", accessibilityStatus: "accessibility_status",
  featured: "featured", lemonProductId: "lemon_product_id", lemonVariantId: "lemon_variant_id", codePreview: "code_preview" };
const DEFAULTS = { priceMinor: 0, currency: "USD", framework: "nextjs", styling: "tailwind", language: "typescript", shortDescription: "", longDescription: "", dependencies: {}, responsive: true, darkMode: false, accessibilityStatus: "untested", featured: false };

export const slugify = (t: string) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "resource";
async function uniqueSlug(db: Db, base: string) {
  for (let i = 1; i <= 50; i++) { const s = i === 1 ? base : `${base}-${i}`; if (!(await db.query("select 1 from resource_slug_history where slug=$1", [s])).rowCount) return s; }
  throw new AppError("CONFLICT", "Could not find a free slug. Choose one explicitly.");
}
function checkPricing(accessType: string, priceMinor: number) {
  if (accessType === "free" && priceMinor !== 0) throw new AppError("VALIDATION_FAILED", "Free resources cannot have a price.");
  if (accessType === "paid" && priceMinor <= 0) throw new AppError("VALIDATION_FAILED", "Paid resources need a price above 0.");
}
async function checkRefs(db: Db, f: { categoryId?: string | null; licenseId?: string | null; tagIds?: string[] }) {
  const miss = (m: string) => { throw new AppError("VALIDATION_FAILED", m); };
  if (f.categoryId && !(await db.query("select 1 from categories where id=$1", [f.categoryId])).rowCount) miss("That category does not exist.");
  if (f.licenseId && !(await db.query("select 1 from licenses where id=$1", [f.licenseId])).rowCount) miss("That license does not exist.");
  if (f.tagIds?.length && (await db.query("select count(*)::int n from tags where id = any($1::uuid[])", [f.tagIds])).rows[0].n !== new Set(f.tagIds).size) miss("One or more tags do not exist.");
}
const setTags = async (db: Db, id: string, tagIds: string[]) => { await db.query("delete from resource_tags where resource_id=$1", [id]); if (tagIds.length) await db.query("insert into resource_tags(resource_id, tag_id) select $1, unnest($2::uuid[])", [id, [...new Set(tagIds)]]); };

export async function createResource(s: Services, a: Actor, input: Create) {
  const f = { ...DEFAULTS, ...input }; checkPricing(f.accessType, f.priceMinor); await checkRefs(s.pool, f);
  const slug = input.slug ?? (await uniqueSlug(s.pool, slugify(input.title)));
  const keys = Object.keys(COLS).filter((k) => (f as any)[k] !== undefined);
  return withTx(s.pool, async (c) => {
    const vals = keys.map((k) => (k === "dependencies" ? JSON.stringify((f as any)[k]) : (f as any)[k]));
    const id = (await c.query(`insert into resources(slug, ${keys.map((k) => COLS[k]).join(",")}) values($1, ${keys.map((_, i) => `$${i + 2}`).join(",")}) returning id`, [slug, ...vals])).rows[0].id as string;
    await setTags(c, id, input.tagIds ?? []);
    await audit(c, a, "resource.create", "resource", id, undefined, { slug, ...Object.fromEntries(keys.map((k) => [k, (f as any)[k]])), tagIds: input.tagIds ?? [] });
    return id;
  });
}
export async function updateResource(s: Services, a: Actor, id: string, input: Update) {
  return withTx(s.pool, async (c) => {
    const row = (await c.query("select * from resources where id=$1 for update", [id])).rows[0];
    if (!row) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    if (row.status === "archived") throw new AppError("RESOURCE_LOCKED", "Archived resources cannot be edited. Restore it to a draft first.");
    const cur: Record<string, unknown> = { resourceType: row.resource_type, accessType: row.access_type, priceMinor: row.price_minor, currency: row.currency, framework: row.framework, styling: row.styling, language: row.language, licenseId: row.license_id, lemonProductId: row.lemon_product_id, lemonVariantId: row.lemon_variant_id };
    if (row.status !== "draft") for (const k of STRUCTURAL_FIELDS) if ((input as any)[k] !== undefined && (input as any)[k] !== cur[k])
      throw new AppError("RESOURCE_LOCKED", `"${k}" defines what customers receive and can only change while the resource is a draft. Release a new version or create a new resource.`);
    checkPricing((input.accessType ?? row.access_type) as string, (input.priceMinor ?? row.price_minor) as number); await checkRefs(c, input);
    const keys = Object.keys(COLS).filter((k) => (input as any)[k] !== undefined);
    if (keys.length) await c.query(`update resources set ${keys.map((k, i) => `${COLS[k]}=$${i + 2}`).join(",")} where id=$1`, [id, ...keys.map((k) => (k === "dependencies" ? JSON.stringify((input as any)[k]) : (input as any)[k]))]);
    if (input.tagIds) await setTags(c, id, input.tagIds);
    const before: Record<string, unknown> = {}; for (const k of keys) before[k] = row[COLS[k]!];
    await audit(c, a, "resource.update", "resource", id, before, { ...Object.fromEntries(keys.map((k) => [k, (input as any)[k]])), ...(input.tagIds ? { tagIds: input.tagIds } : {}) });
  });
}
/** Renaming keeps every old slug reserved forever; the API redirects old slugs to the current one. */
export async function renameSlug(s: Services, a: Actor, id: string, slug: string) {
  return withTx(s.pool, async (c) => {
    const row = (await c.query("select slug, status from resources where id=$1 for update", [id])).rows[0];
    if (!row) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    if (row.status === "archived") throw new AppError("RESOURCE_LOCKED", "Archived resources keep their slug. Restore it first.");
    if (row.slug === slug) return;
    await c.query("update resources set slug=$2 where id=$1", [id, slug]);
    await audit(c, a, "resource.rename_slug", "resource", id, { slug: row.slug }, { slug });
  });
}
export async function setStatus(s: Services, a: Actor, id: string, to: "archived" | "draft") {
  return withTx(s.pool, async (c) => {
    const row = (await c.query("select status from resources where id=$1 for update", [id])).rows[0];
    if (!row) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    if (to === "archived" && row.status === "archived") throw new AppError("CONFLICT", "Already archived.");
    if (to === "draft" && row.status !== "archived") throw new AppError("CONFLICT", "Only archived resources can be restored.");
    await c.query("update resources set status=$2 where id=$1", [id, to]); // entitlements are untouched: buyers keep access
    await audit(c, a, to === "archived" ? "resource.archive" : "resource.restore", "resource", id, { status: row.status }, { status: to });
  });
}
export async function setPreview(s: Services, a: Actor, id: string, html: string) {
  return withTx(s.pool, async (c) => {
    const row = (await c.query("select status from resources where id=$1 for update", [id])).rows[0];
    if (!row) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    if (row.status === "archived") throw new AppError("RESOURCE_LOCKED", "Archived resources cannot be edited.");
    const sha = crypto.createHash("sha256").update(html).digest("hex");
    await c.query("insert into resource_previews(resource_id, html, html_sha256, updated_by) values($1,$2,$3,$4) on conflict (resource_id) do update set html=excluded.html, html_sha256=excluded.html_sha256, updated_by=excluded.updated_by, updated_at=now()", [id, html, sha, a.id]);
    await audit(c, a, "resource.set_preview", "resource", id, undefined, { sha256: sha, bytes: html.length });
  });
}
export async function createCategory(s: Services, a: Actor, i: z.infer<typeof categorySchema>) {
  return withTx(s.pool, async (c) => { const id = (await c.query("insert into categories(slug,name,description) values($1,$2,$3) returning id", [i.slug, i.name, i.description])).rows[0].id as string; await audit(c, a, "category.create", "category", id, undefined, i); return id; });
}
export async function updateCategory(s: Services, a: Actor, id: string, i: z.infer<typeof categoryUpdateSchema>) {
  return withTx(s.pool, async (c) => { const old = (await c.query("select name, description from categories where id=$1 for update", [id])).rows[0]; if (!old) throw new AppError("NOT_FOUND", "Category not found.");
    await c.query("update categories set name=$2, description=$3 where id=$1", [id, i.name ?? old.name, i.description ?? old.description]); await audit(c, a, "category.update", "category", id, old, i); });
}
export async function createTag(s: Services, a: Actor, i: z.infer<typeof tagSchema>) {
  return withTx(s.pool, async (c) => { const id = (await c.query("insert into tags(slug,name) values($1,$2) returning id", [i.slug, i.name])).rows[0].id as string; await audit(c, a, "tag.create", "tag", id, undefined, i); return id; });
}
export async function createLicense(s: Services, a: Actor, i: z.infer<typeof licenseSchema>) {
  return withTx(s.pool, async (c) => {
    const id = (await c.query(`insert into licenses(license_type,version,title,body_markdown,allows_personal,allows_commercial,allows_client_projects,allows_redistribution,allows_resale,allows_white_label)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [i.licenseType, i.version, i.title, i.bodyMarkdown, i.allowsPersonal, i.allowsCommercial, i.allowsClientProjects, i.allowsRedistribution, i.allowsResale, i.allowsWhiteLabel])).rows[0].id as string;
    await audit(c, a, "license.create", "license", id, undefined, { type: i.licenseType, version: i.version }); return id;
  });
}
export type { pg };
