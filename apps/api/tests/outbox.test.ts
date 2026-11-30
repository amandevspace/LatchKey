import test from "node:test";
import assert from "node:assert/strict";
import { enqueueEmail, dispatchPending } from "../src/email/outbox.js";
import type { Mailer, Message } from "../src/email/mailer.js";
import { createLogger } from "../src/logger.js";
import { startTestApp } from "./helpers.js";

let t: Awaited<ReturnType<typeof startTestApp>>;
test.before(async () => { t = await startTestApp(); });
test.after(async () => { await t.close(); });
const log = createLogger("error"), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const row = async (key: string) => (await t.pool.query("select * from email_outbox where dedupe_key=$1", [key])).rows[0];
const add = (key: string, to = "o@x.com") => enqueueEmail(t.pool, { dedupeKey: key, to, template: "verify_email", payload: { name: "O", link: "http://x/verify?token=abc" } });
const due = (key: string) => t.pool.query("update email_outbox set send_after = now() - interval '1 second' where dedupe_key=$1", [key]);
class Collect implements Mailer { sent: Message[] = []; async send(m: Message) { this.sent.push(m); } }

test("normal: pending -> sent, payload scrubbed, nothing left in processing", async () => {
  await add("n1"); const m = new Collect();
  assert.equal(await dispatchPending(t.pool, m, log), 1);
  const r = await row("n1"); assert.equal(r.status, "sent"); assert.equal(r.attempts, 1); assert.deepEqual(r.payload, {}); assert.ok(r.sent_at && r.processed_at); assert.equal(r.locked_until, null);
  assert.equal(await dispatchPending(t.pool, m, log), 0); assert.equal(m.sent.length, 1);
});
test("no database transaction is held open while the provider call is in flight", async () => {
  await add("tx1"); let idle = -1, state = "";
  const m: Mailer = { async send() {
    const r = await t.pool.query("select count(*)::int n, max(state) s from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'"); idle = r.rows[0].n; state = r.rows[0].s;
    const p = await row("tx1"); assert.equal(p.status, "processing"); assert.ok(p.locked_until > new Date()); // the lease is visible to other workers during the send
  } };
  await dispatchPending(t.pool, m, log); assert.equal(idle, 0, `open transaction: ${state}`);
});
test("failure: pending -> provider error -> retry later -> sent; the error is recorded", async () => {
  await add("f1"); let fail = true;
  const m: Mailer = { async send() { if (fail) throw new Error("provider 503"); } };
  assert.equal(await dispatchPending(t.pool, m, log), 0);
  let r = await row("f1"); assert.equal(r.status, "pending"); assert.equal(r.attempts, 1); assert.equal(r.last_error, "provider 503"); assert.ok(r.send_after > new Date()); // backoff
  assert.equal(await dispatchPending(t.pool, m, log), 0); // not due yet
  fail = false; await due("f1"); assert.equal(await dispatchPending(t.pool, m, log), 1);
  r = await row("f1"); assert.equal(r.status, "sent"); assert.equal(r.attempts, 2); assert.equal(r.last_error, null);
});
test("crash recovery: an expired lease is re-claimed; a live lease is not", async () => {
  await add("c1"); const m = new Collect();
  await t.pool.query("update email_outbox set status='processing', claim_id=gen_random_uuid(), attempts=1, locked_until = now() + interval '30 seconds' where dedupe_key='c1'"); // worker A claimed it and is alive
  assert.equal(await dispatchPending(t.pool, m, log), 0); assert.equal(m.sent.length, 0);
  await t.pool.query("update email_outbox set locked_until = now() - interval '1 second' where dedupe_key='c1'"); // worker A crashed; lease expired
  assert.equal(await dispatchPending(t.pool, m, log), 1);
  const r = await row("c1"); assert.equal(r.status, "sent"); assert.equal(r.attempts, 2); assert.equal(m.sent.length, 1);
});
test("duplicate workers: concurrent dispatchers send each email exactly once", async () => {
  for (let i = 0; i < 6; i++) await add(`d${i}`, `d${i}@x.com`);
  const sentTo: string[] = []; const slow: Mailer = { async send(m) { await sleep(150); sentTo.push(m.to); } };
  const totals = await Promise.all([1, 2, 3, 4].map(() => dispatchPending(t.pool, slow, log, { limit: 3 })));
  assert.equal(totals.reduce((a, b) => a + b, 0), 6); assert.equal(new Set(sentTo).size, 6); assert.equal(sentTo.length, 6);
});
test("a worker that lost its lease cannot overwrite the new owner's result", async () => {
  await add("l1"); const calls: string[] = [];
  const slowA: Mailer = { async send() { calls.push("A"); await sleep(1500); } }, fastB = new Collect();
  const a = dispatchPending(t.pool, slowA, log, { leaseSeconds: 1 });
  await sleep(1200); await dispatchPending(t.pool, fastB, log, { leaseSeconds: 60 }); // lease expired, B takes over
  await a;
  assert.equal(fastB.sent.length, 1); assert.equal((await row("l1")).status, "sent"); assert.equal((await row("l1")).attempts, 2); // at-least-once: both sent, one result recorded
});
test("retry limit: repeated failures end in the terminal 'failed' state and stop retrying", async () => {
  await add("r1"); let n = 0; const bad: Mailer = { async send() { n++; throw new Error("always down"); } };
  for (let i = 0; i < 3; i++) { await dispatchPending(t.pool, bad, log, { maxAttempts: 3 }); await due("r1"); }
  const r = await row("r1"); assert.equal(r.status, "failed"); assert.equal(r.attempts, 3); assert.equal(r.last_error, "always down"); assert.ok(r.processed_at);
  await dispatchPending(t.pool, bad, log, { maxAttempts: 3 }); assert.equal(n, 3);
});
test("a message whose worker crashed on the final attempt is marked failed, not retried forever", async () => {
  await add("r2"); const m = new Collect();
  await t.pool.query("update email_outbox set status='processing', claim_id=gen_random_uuid(), attempts=3, locked_until = now() - interval '1 second' where dedupe_key='r2'");
  await dispatchPending(t.pool, m, log, { maxAttempts: 3 });
  const r = await row("r2"); assert.equal(r.status, "failed"); assert.match(r.last_error, /final attempt/); assert.equal(m.sent.length, 0);
});
test("enqueue is idempotent by dedupe key", async () => {
  await add("i1"); await add("i1"); await add("i1");
  assert.equal((await t.pool.query("select count(*)::int n from email_outbox where dedupe_key='i1'")).rows[0].n, 1);
});
