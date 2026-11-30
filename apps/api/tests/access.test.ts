import test from "node:test";
import assert from "node:assert/strict";
import { canDownload } from "@latchkey/shared";
import { computeAccess, type EntitlementFacts, type ResourceFacts } from "../src/resources/access.js";

const now = new Date("2026-10-09T12:00:00Z"), h = (n: number) => new Date(now.getTime() + n * 3600_000);
const res = (o: Partial<ResourceFacts> = {}): ResourceFacts => ({ id: "r1", status: "published", accessType: "free", priceMinor: 0, currency: "USD", ...o });
const buy = (o: Partial<EntitlementFacts> = {}): EntitlementFacts => ({ source: "purchase", scope: "resource", resourceId: "r1", status: "active", expiresAt: null, creditsLeft: null, licenseSnapshotId: "snap1", ...o });
const ad = (o: Partial<EntitlementFacts> = {}): EntitlementFacts => ({ source: "ad_unlock", scope: "all_premium", resourceId: null, status: "active", expiresAt: h(10), creditsLeft: 3, licenseSnapshotId: null, ...o });
const user = { role: "user" as const }, a = (r: ResourceFacts, u: typeof user | { role: "admin" } | null, e: EntitlementFacts[] = []) => computeAccess(r, u, e, now);

test("guests: login required for public resources, unavailable otherwise", () => {
  for (const t of ["free", "paid", "premium"] as const) assert.deepEqual(a(res({ accessType: t }), null), { state: "login_required" });
  assert.deepEqual(a(res({ status: "draft" }), null), { state: "unavailable", reason: "draft" }); assert.deepEqual(a(res({ status: "archived" }), null), { state: "unavailable", reason: "archived" });
});
test("free, paid and admin", () => {
  assert.deepEqual(a(res(), user), { state: "free" });
  assert.deepEqual(a(res({ accessType: "paid", priceMinor: 900 }), user), { state: "purchase_required", priceMinor: 900, currency: "USD" });
  assert.deepEqual(a(res({ status: "draft" }), { role: "admin" }), { state: "admin" });
  assert.deepEqual(a(res({ status: "draft" }), user), { state: "unavailable", reason: "draft" });
});
test("purchases win over everything, including archived and draft resources; revoked purchases do not count", () => {
  const paid = res({ accessType: "paid", priceMinor: 900 });
  assert.deepEqual(a(paid, user, [buy()]), { state: "purchased", licenseSnapshotId: "snap1" });
  assert.equal(a({ ...paid, status: "archived" }, user, [buy()]).state, "purchased");
  assert.equal(a(paid, user, [buy({ status: "revoked" })]).state, "purchase_required");
  assert.equal(a(paid, user, [buy({ resourceId: "other" })]).state, "purchase_required"); // a purchase of a different resource grants nothing here
  assert.equal(a(res({ status: "archived" }), user, []).state, "unavailable");
});
test("premium: locked, unlocked, out of credits, expired, revoked", () => {
  const p = res({ accessType: "premium" });
  assert.deepEqual(a(p, user), { state: "premium_locked", priceMinor: null, currency: "USD" });
  assert.deepEqual(a(res({ accessType: "premium", priceMinor: 1900 }), user), { state: "premium_locked", priceMinor: 1900, currency: "USD" });
  assert.deepEqual(a(p, user, [ad()]), { state: "premium_unlocked", creditsLeft: 3, expiresAt: h(10).toISOString() });
  assert.deepEqual(a(p, user, [ad({ creditsLeft: 0 })]), { state: "premium_out_of_credits", expiresAt: h(10).toISOString() });
  assert.deepEqual(a(p, user, [ad({ expiresAt: h(-1) })]), { state: "premium_expired", expiredAt: h(-1).toISOString() });
  assert.deepEqual(a(p, user, [ad({ status: "expired", expiresAt: h(-5) })]), { state: "premium_expired", expiredAt: h(-5).toISOString() });
  assert.equal(a(p, user, [ad({ status: "revoked" })]).state, "premium_locked");
  assert.equal(a(p, user, [ad({ expiresAt: h(-1), creditsLeft: 2 })]).state, "premium_expired"); // credits do not outlive the window
  const two = a(p, user, [ad({ creditsLeft: 1, expiresAt: h(2) }), ad({ creditsLeft: 2, expiresAt: h(20) }), ad({ expiresAt: h(-3) })]);
  assert.deepEqual(two, { state: "premium_unlocked", creditsLeft: 3, expiresAt: h(20).toISOString() });
  assert.equal(a(p, user, [ad({ creditsLeft: 0 }), ad({ creditsLeft: 2 })]).state, "premium_unlocked");
});
test("ad unlocks never grant paid resources, and purchases still work for premium", () => {
  assert.equal(a(res({ accessType: "paid", priceMinor: 900 }), user, [ad()]).state, "purchase_required");
  assert.equal(a(res({ accessType: "premium", priceMinor: 1900 }), user, [buy()]).state, "purchased");
});
test("canDownload is derived from the state, never guessed by the client", () => {
  const yes = ["admin", "free", "purchased", "premium_unlocked"], states = [{ state: "admin" }, { state: "free" }, { state: "purchased", licenseSnapshotId: "s" }, { state: "premium_unlocked", creditsLeft: 1, expiresAt: "x" },
    { state: "login_required" }, { state: "unavailable", reason: "draft" }, { state: "purchase_required", priceMinor: 1, currency: "USD" }, { state: "premium_locked", priceMinor: null, currency: "USD" },
    { state: "premium_expired", expiredAt: "x" }, { state: "premium_out_of_credits", expiresAt: "x" }] as const;
  for (const s of states) assert.equal(canDownload(s as any), yes.includes(s.state), s.state);
});
