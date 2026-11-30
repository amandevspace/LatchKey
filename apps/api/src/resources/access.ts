import type { AccessState } from "@latchkey/shared";
import type { Db } from "../db.js";

export interface ResourceFacts { id: string; status: "draft" | "published" | "archived"; accessType: "free" | "paid" | "premium"; priceMinor: number; currency: string }
export interface EntitlementFacts { source: "purchase" | "ad_unlock"; scope: "resource" | "all_premium"; resourceId: string | null; status: "active" | "revoked" | "expired"; expiresAt: Date | null; creditsLeft: number | null; licenseSnapshotId: string | null }

/**
 * The single place that decides what a user may do with a resource. Pure and exhaustively tested; the client never decides.
 * Order matters: ownership beats everything (archived resources stay available to buyers), then availability, then access type.
 * Revoked entitlements are ignored everywhere.
 */
export function computeAccess(r: ResourceFacts, user: { role: "user" | "admin" } | null, ents: EntitlementFacts[], now = new Date()): AccessState {
  const unavailable = (): AccessState => ({ state: "unavailable", reason: r.status === "archived" ? "archived" : "draft" });
  if (!user) return r.status === "published" ? { state: "login_required" } : unavailable();
  if (user.role === "admin") return { state: "admin" };
  const bought = ents.find((e) => e.source === "purchase" && e.scope === "resource" && e.resourceId === r.id && e.status === "active" && (!e.expiresAt || e.expiresAt > now));
  if (bought) return { state: "purchased", licenseSnapshotId: bought.licenseSnapshotId! };
  if (r.status !== "published") return unavailable();
  if (r.accessType === "free") return { state: "free" };
  if (r.accessType === "paid") return { state: "purchase_required", priceMinor: r.priceMinor, currency: r.currency };
  const ad = ents.filter((e) => e.source === "ad_unlock" && e.scope === "all_premium" && e.status !== "revoked" && e.expiresAt);
  const live = ad.filter((e) => e.status === "active" && e.expiresAt! > now);
  if (live.length) {
    const expiresAt = new Date(Math.max(...live.map((e) => e.expiresAt!.getTime()))).toISOString(), creditsLeft = live.reduce((n, e) => n + (e.creditsLeft ?? 0), 0);
    return creditsLeft > 0 ? { state: "premium_unlocked", creditsLeft, expiresAt } : { state: "premium_out_of_credits", expiresAt };
  }
  if (ad.length) return { state: "premium_expired", expiredAt: new Date(Math.max(...ad.map((e) => e.expiresAt!.getTime()))).toISOString() };
  return { state: "premium_locked", priceMinor: r.priceMinor > 0 ? r.priceMinor : null, currency: r.currency };
}

/**
 * Loads exactly the entitlement facts access depends on, with no arbitrary row cap:
 *  1. the purchase entitlement for THIS resource, queried by itself, so newer ad unlocks can never hide it;
 *  2. every ad unlock that is currently live (bounded in practice by the daily unlock cap);
 *  3. the most recent ad-unlock expiry, so "expired" reports the real last expiry however many old unlocks exist.
 */
export async function loadAccess(db: Db, r: ResourceFacts, user: { id: string; role: "user" | "admin" } | null): Promise<AccessState> {
  if (!user) return computeAccess(r, null, []);
  const [bought, live, expired] = await Promise.all([
    db.query(`select source, scope, resource_id, status, expires_at, download_credits, license_snapshot_id from entitlements
      where user_id = $1 and resource_id = $2 and source = 'purchase' and status = 'active' and (expires_at is null or expires_at > now()) order by created_at limit 1`, [user.id, r.id]),
    db.query(`select source, scope, resource_id, status, expires_at, download_credits, license_snapshot_id from entitlements
      where user_id = $1 and source = 'ad_unlock' and status = 'active' and expires_at > now()`, [user.id]),
    db.query(`select max(expires_at) at from entitlements where user_id = $1 and source = 'ad_unlock' and status <> 'revoked' and expires_at is not null and (expires_at <= now() or status = 'expired')`, [user.id]),
  ]);
  const facts = [...bought.rows, ...live.rows].map((x) => ({ source: x.source, scope: x.scope, resourceId: x.resource_id, status: x.status, expiresAt: x.expires_at, creditsLeft: x.download_credits, licenseSnapshotId: x.license_snapshot_id }) as EntitlementFacts);
  if (expired.rows[0].at) facts.push({ source: "ad_unlock", scope: "all_premium", resourceId: null, status: "expired", expiresAt: expired.rows[0].at, creditsLeft: null, licenseSnapshotId: null });
  return computeAccess(r, user, facts);
}
export const factsOf = (row: any): ResourceFacts => ({ id: row.id, status: row.status, accessType: row.access_type, priceMinor: row.price_minor, currency: row.currency });
