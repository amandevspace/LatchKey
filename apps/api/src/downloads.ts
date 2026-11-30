import { canDownload } from "@latchkey/shared";
import { AppError } from "./errors.js";
import { withTx } from "./db.js";
import type { Services } from "./deps.js";
import { factsOf, loadAccess } from "./resources/access.js";
import type pg from "pg";

export interface DownloadResult { url: string; expiresAt: string; filename: string; version: string; versionId: string; accessReason: string; creditSpent: boolean; creditsLeft: number | null; reused: boolean }
const REASON = { free: "free", purchased: "purchase", admin: "admin", premium_unlocked: "ad_unlock" } as const;

/**
 * Authorizes ONE download and returns a short-lived signed URL. Nothing the client sends (access type, price, entitlement, credits)
 * is trusted: access comes from the server's entitlements. Order of operations:
 *   1. resolve resource and version (published versions only); 2. compute access; 3. check the object exists in storage (before any
 *   database transaction); 4. in ONE transaction: spend a premium credit atomically, record the download, and create the signed URL.
 * A failure anywhere in step 4 (including signing) rolls back the credit, so a failed request never costs a credit.
 * Retries with the same Idempotency-Key return a fresh signed URL for the SAME authorization without spending again.
 */
export async function authorizeDownload(s: Services, user: { id: string; role: "user" | "admin" }, slug: string, o: { versionId?: string; idempotencyKey?: string; ipHash?: string }): Promise<DownloadResult> {
  const r = (await s.pool.query("select * from resources where slug=$1", [slug])).rows[0];
  if (!r) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
  const access = await loadAccess(s.pool, factsOf(r), user);
  if (r.status !== "published" && access.state !== "purchased" && access.state !== "admin") throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
  const deny = async (reason: string, code: "FORBIDDEN" | "NO_PREMIUM_CREDITS", message: string): Promise<never> => {
    await s.pool.query("insert into download_denials(user_id, resource_id, reason, ip_hash) values($1,$2,$3,$4)", [user.id, r.id, reason, o.ipHash ?? null]).catch(() => {});
    throw new AppError(code, message);
  };
  if (!canDownload(access)) {
    if (access.state === "premium_out_of_credits") return deny("premium_out_of_credits", "NO_PREMIUM_CREDITS", "You have no premium downloads left in this unlock window.");
    const msg: Record<string, string> = { purchase_required: "This resource must be purchased before it can be downloaded.", premium_locked: "Unlock premium access to download this resource.", premium_expired: "Your premium access has expired.", unavailable: "This resource is not available." };
    return deny(access.state, "FORBIDDEN", msg[access.state] ?? "You do not have access to this resource.");
  }
  const v = (await s.pool.query(`select v.*, vs.published_at from resource_versions v join version_states vs on vs.version_id = v.id where v.resource_id = $1 and vs.state = 'published' ${o.versionId ? "and v.id = $2" : ""}
    order by vs.published_at desc limit 1`, o.versionId ? [r.id, o.versionId] : [r.id])).rows[0];
  if (!v) throw new AppError("RESOURCE_NOT_FOUND", "No published version is available.");
  try { if (!(await s.storage.exists(v.package_storage_key))) throw new Error("object missing"); }
  catch (err) { s.logger.error("published package is not retrievable from storage", { resourceId: r.id, versionId: v.id, err }); throw new AppError("STORAGE_UNAVAILABLE", "This download is temporarily unavailable. Try again later."); }
  const reason = REASON[access.state as keyof typeof REASON], filename = `${r.slug}-${v.version}.zip`;
  const sign = async () => s.storage.presignGet(v.package_storage_key, { expiresSeconds: s.config.downloadTtlSeconds, filename, contentType: "application/zip" });
  const fromRow = async (row: any, creditsLeft: number | null, reused: boolean): Promise<DownloadResult> => { const p = await sign(); return { url: p.url, expiresAt: p.expiresAt.toISOString(), filename, version: v.version, versionId: v.id, accessReason: row.access_reason, creditSpent: row.credit_spent, creditsLeft, reused }; };
  const run = () => withTx(s.pool, async (c) => {
    if (o.idempotencyKey) {
      const ex = (await c.query("select * from downloads where user_id=$1 and idempotency_key=$2", [user.id, o.idempotencyKey])).rows[0];
      if (ex) { if (ex.resource_id !== r.id || ex.version_id !== v.id) throw new AppError("CONFLICT", "That Idempotency-Key was already used for a different download."); return fromRow(ex, null, true); }
    }
    let entitlementId: string | null = null, snapshotId: string | null = null, spent = false, left: number | null = null;
    if (reason === "purchase") { const e = (await c.query("select id, license_snapshot_id from entitlements where user_id=$1 and resource_id=$2 and source='purchase' and status='active' and (expires_at is null or expires_at > now()) order by created_at limit 1", [user.id, r.id])).rows[0]; entitlementId = e.id; snapshotId = e.license_snapshot_id; }
    if (reason === "ad_unlock") {
      const e = await spendCredit(c, user.id);
      if (!e && o.idempotencyKey) { const ex = (await c.query("select * from downloads where user_id=$1 and idempotency_key=$2", [user.id, o.idempotencyKey])).rows[0]; if (ex) return fromRow(ex, null, true); } // a parallel retry of the same request already won
      if (!e) throw new AppError("NO_PREMIUM_CREDITS", "You have no premium downloads left in this unlock window."); // thrown (not recorded) here: this transaction holds a connection, and recording needs another
      entitlementId = e; spent = true;
      left = (await c.query("select coalesce(sum(download_credits),0)::int n from entitlements where user_id=$1 and source='ad_unlock' and status='active' and expires_at > now()", [user.id])).rows[0].n;
    }
    snapshotId ??= (await c.query("select snapshot_license($1) id", [v.license_id])).rows[0].id;
    const row = (await c.query(`insert into downloads(user_id, resource_id, version_id, entitlement_id, ip_hash, license_snapshot_id, idempotency_key, credit_spent, access_reason)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`, [user.id, r.id, v.id, entitlementId, o.ipHash ?? null, snapshotId, o.idempotencyKey ?? null, spent, reason])).rows[0];
    return fromRow(row, left, false); // signing is local computation; if it throws, the whole transaction (and the credit) rolls back
  });
  const attempt = async () => { try { return await run(); } catch (e) { if (e instanceof AppError && e.code === "NO_PREMIUM_CREDITS") await deny("premium_out_of_credits", "NO_PREMIUM_CREDITS", e.message).catch(() => {}); throw e; } };
  try { return await attempt(); } catch (e: any) { if (e?.code === "23505" && e.constraint === "downloads_idempotency") return attempt(); throw e; }
}

/** Atomically spends one credit from the soonest-expiring live unlock. The outer WHERE is re-checked after any lock wait, so two requests can never spend the same last credit. */
async function spendCredit(c: pg.PoolClient, userId: string): Promise<string | null> {
  for (let i = 0; i < 4; i++) {
    const r = await c.query(`update entitlements set download_credits = download_credits - 1
      where id = (select id from entitlements where user_id = $1 and source = 'ad_unlock' and status = 'active' and expires_at > now() and download_credits > 0 order by expires_at, id limit 1)
        and user_id = $1 and status = 'active' and expires_at > now() and download_credits > 0 returning id`, [userId]);
    if (r.rowCount) return r.rows[0].id;
    if (!(await c.query("select 1 from entitlements where user_id=$1 and source='ad_unlock' and status='active' and expires_at > now() and download_credits > 0 limit 1", [userId])).rowCount) return null; // nothing left to try
  }
  return null;
}
