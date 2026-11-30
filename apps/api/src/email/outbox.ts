import crypto from "node:crypto";
import type pg from "pg";
import type { Db } from "../db.js";
import type { Logger } from "../logger.js";
import type { Mailer, Message } from "./mailer.js";

export type Template = "verify_email" | "reset_password";
export function render(template: Template, payload: { name?: string; link: string }): Omit<Message, "to"> {
  const hi = `Hi${payload.name ? " " + payload.name : ""},`;
  return template === "verify_email"
    ? { subject: "Confirm your Latchkey email", text: `${hi}\n\nConfirm your email address:\n${payload.link}\n\nThis link expires in 24 hours.` }
    : { subject: "Reset your Latchkey password", text: `${hi}\n\nReset your password:\n${payload.link}\n\nThis link expires in 1 hour. If you didn't ask for this, ignore this email.` };
}
/** Idempotent: the same dedupe key never creates a second email. */
export const enqueueEmail = (db: Db, e: { dedupeKey: string; to: string; template: Template; payload: object }) =>
  db.query("insert into email_outbox(dedupe_key, to_email, template, payload) values($1,$2,$3,$4) on conflict (dedupe_key) do nothing", [e.dedupeKey, e.to, e.template, e.payload]);

export interface DispatchOptions { limit?: number; leaseSeconds?: number; maxAttempts?: number }

/**
 * Delivery semantics: AT-LEAST-ONCE, never exactly-once.
 *  1. CLAIM  (one short statement, no open transaction afterwards): pending or lease-expired rows become 'processing'
 *     with a fresh claim_id and a lease. FOR UPDATE SKIP LOCKED means two workers never claim the same row.
 *  2. SEND   outside any database transaction.
 *  3. FINISH (one short statement): only the worker that still holds the claim_id can mark the row sent, retry, or failed.
 * A worker that crashes after claiming simply lets the lease expire; another worker re-claims it. A crash between a
 * successful send and step 3 means the message can be sent a second time. Email providers cannot offer more than this.
 * Every claim counts as an attempt, so a message that keeps crashing workers still reaches 'failed'.
 */
export async function dispatchPending(pool: pg.Pool, mailer: Mailer, logger: Logger, o: DispatchOptions = {}) {
  const { limit = 20, leaseSeconds = 60, maxAttempts = 5 } = o;
  await pool.query(`update email_outbox set status='failed', processed_at=now(), locked_until=null, claim_id=null, last_error=coalesce(last_error,'worker stopped during the final attempt')
    where status='processing' and locked_until < now() and attempts >= $1`, [maxAttempts]);
  const claimId = crypto.randomUUID();
  const rows = (await pool.query(`update email_outbox set status='processing', claim_id=$1, processing_started_at=now(), locked_until = now() + make_interval(secs => $2), attempts = attempts + 1
    where id in (select id from email_outbox where (status='pending' and send_after <= now()) or (status='processing' and locked_until < now())
                 order by send_after limit $3 for update skip locked) returning *`, [claimId, leaseSeconds, limit])).rows;
  let sent = 0;
  for (const r of rows) {
    let failure: unknown;
    try { await mailer.send({ to: r.to_email, ...render(r.template, r.payload) }); } catch (e) { failure = e; }
    if (!failure) {
      const u = await pool.query("update email_outbox set status='sent', sent_at=now(), processed_at=now(), payload='{}', locked_until=null, last_error=null where id=$1 and claim_id=$2 and status='processing'", [r.id, claimId]);
      if (u.rowCount) sent++; else logger.warn("email lease was lost before completion; it may be sent again", { outboxId: r.id });
    } else {
      const final = r.attempts >= maxAttempts, msg = String((failure as Error)?.message ?? failure).slice(0, 500);
      await pool.query(`update email_outbox set status=$3::text, last_error=$4, locked_until=null, processed_at = case when $3::text='failed' then now() end, send_after = now() + make_interval(mins => $5)
        where id=$1 and claim_id=$2 and status='processing'`, [r.id, claimId, final ? "failed" : "pending", msg, 2 ** r.attempts]);
      logger.warn("email send failed", { outboxId: r.id, attempts: r.attempts, final, err: failure });
    }
  }
  return sent;
}
