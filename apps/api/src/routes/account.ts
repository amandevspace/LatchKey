import { Router } from "express";
import { z } from "zod";
import type { Services } from "../deps.js";
import { asyncHandler } from "../errors.js";
import { parse, requireUser } from "../middleware/index.js";

/** What the signed-in user owns and has downloaded. Everything here is read from entitlements and download records on the server. */
export function accountRoutes(s: Services) {
  const r = Router(); r.use(requireUser);
  r.get("/library", asyncHandler(async (req, res) => {
    const uid = req.user!.id;
    const [purchases, unlocks, downloads] = await Promise.all([
      s.pool.query(`select r.slug, r.title, r.short_description, r.resource_type, r.access_type, r.status, e.created_at purchased_at, ls.license_type, ls.license_version, ls.title license_title, ls.terms,
          (select v.version from version_states vs join resource_versions v on v.id = vs.version_id where v.resource_id = r.id and vs.state = 'published' order by vs.published_at desc limit 1) latest_version
        from entitlements e join resources r on r.id = e.resource_id join license_snapshots ls on ls.id = e.license_snapshot_id
        where e.user_id = $1 and e.source = 'purchase' and e.status = 'active' and (e.expires_at is null or e.expires_at > now()) order by e.created_at desc`, [uid]),
      s.pool.query("select coalesce(sum(download_credits),0)::int credits, max(expires_at) expires_at from entitlements where user_id = $1 and source = 'ad_unlock' and status = 'active' and expires_at > now()", [uid]),
      s.pool.query(`select d.id, d.created_at, d.access_reason, d.credit_spent, r.slug, r.title, v.version from downloads d join resources r on r.id = d.resource_id join resource_versions v on v.id = d.version_id where d.user_id = $1 order by d.created_at desc limit 20`, [uid]),
    ]);
    const u = unlocks.rows[0];
    res.json({ purchases: purchases.rows.map((p: any) => ({ slug: p.slug, title: p.title, shortDescription: p.short_description, resourceType: p.resource_type, accessType: p.access_type, status: p.status, purchasedAt: p.purchased_at, latestVersion: p.latest_version,
      license: { type: p.license_type, version: p.license_version, title: p.license_title, terms: p.terms } })),
      premium: u.expires_at ? { creditsLeft: u.credits, expiresAt: u.expires_at } : null,
      recentDownloads: downloads.rows.map((d: any) => ({ id: d.id, at: d.created_at, slug: d.slug, title: d.title, version: d.version, reason: d.access_reason, creditSpent: d.credit_spent })) });
  }));
  r.get("/downloads", asyncHandler(async (req, res) => {
    const q = parse(z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }), req.query);
    const total = (await s.pool.query("select count(*)::int n from downloads where user_id=$1", [req.user!.id])).rows[0].n;
    const rows = (await s.pool.query(`select d.id, d.created_at, d.access_reason, d.credit_spent, r.slug, r.title, v.version from downloads d join resources r on r.id = d.resource_id join resource_versions v on v.id = d.version_id
      where d.user_id = $1 order by d.created_at desc, d.id limit $2 offset $3`, [req.user!.id, q.limit, (q.page - 1) * q.limit])).rows;
    res.json({ items: rows.map((d: any) => ({ id: d.id, at: d.created_at, slug: d.slug, title: d.title, version: d.version, reason: d.access_reason, creditSpent: d.credit_spent })), page: q.page, limit: q.limit, total, hasNext: q.page * q.limit < total });
  }));
  return r;
}
