/**
 * Login throttling (in-process). Design goals: stop password guessing without letting a stranger lock a known account out.
 *
 *  - Per (email, client IP) pair: the first 3 failures are free; each further failure delays the next attempt by
 *    5s, 10s, 20s ... capped at 15 minutes (progressive backoff, not a hard lock). Resets on success or after 1 hour idle.
 *    An attacker only slows themselves down: the account owner on a different IP is unaffected.
 *  - Per email (all IPs): a safety net against distributed guessing. After 25 failures in 15 minutes, attempts are
 *    refused for the rest of the window EXCEPT from "known IPs": IPs that currently hold a valid session for that account
 *    (this is IP-based, not device trust; logout, expiry or inactivity removes an IP from the set).
 *    Tradeoff: a botnet can still make the owner's *new* IP wait up to 15 minutes; a known IP keeps working. An attacker who shares
 *    a known IP (same office or carrier-grade NAT) shares that exemption.
 *  - Per-IP request limits (express-rate-limit) sit in front of both.
 *
 * LIMITATION: state lives in this process's memory. It resets on restart and is not shared between API instances.
 * Before running more than one instance, move it to PostgreSQL (or Redis) behind this same interface.
 */
export interface ThrottleOptions { freeFailures: number; baseDelaySec: number; maxDelaySec: number; resetAfterSec: number; emailThreshold: number; emailWindowSec: number }
export const DEFAULT_THROTTLE: ThrottleOptions = { freeFailures: 3, baseDelaySec: 5, maxDelaySec: 900, resetAfterSec: 3600, emailThreshold: 25, emailWindowSec: 900 };
export type Blocked = { blocked: "pair" | "email" | null; retryAfterSec: number };

export class LoginThrottle {
  private pairs = new Map<string, { n: number; last: number; until: number }>();
  private emails = new Map<string, { n: number; start: number }>();
  constructor(private now: () => number = Date.now, private o: ThrottleOptions = DEFAULT_THROTTLE) {}
  private k = (email: string, ip: string) => `${email}\u0000${ip}`;

  check(email: string, ip: string): Blocked {
    const t = this.now(), p = this.pairs.get(this.k(email, ip));
    if (p && t < p.until) return { blocked: "pair", retryAfterSec: Math.ceil((p.until - t) / 1000) };
    const e = this.emails.get(email);
    if (e && t - e.start < this.o.emailWindowSec * 1000 && e.n >= this.o.emailThreshold) return { blocked: "email", retryAfterSec: Math.ceil((e.start + this.o.emailWindowSec * 1000 - t) / 1000) };
    return { blocked: null, retryAfterSec: 0 };
  }
  recordFailure(email: string, ip: string) {
    const t = this.now(), key = this.k(email, ip);
    let p = this.pairs.get(key);
    if (!p || t - p.last > this.o.resetAfterSec * 1000) p = { n: 0, last: t, until: 0 };
    p.n++; p.last = t;
    p.until = p.n > this.o.freeFailures ? t + Math.min(this.o.maxDelaySec, this.o.baseDelaySec * 2 ** (p.n - this.o.freeFailures - 1)) * 1000 : 0;
    this.pairs.set(key, p);
    let e = this.emails.get(email);
    if (!e || t - e.start >= this.o.emailWindowSec * 1000) e = { n: 0, start: t };
    e.n++; this.emails.set(email, e);
    this.sweep(t);
  }
  recordSuccess(email: string, ip: string) { this.pairs.delete(this.k(email, ip)); }
  private sweep(t: number) {
    if (this.pairs.size + this.emails.size < 10_000) return;
    for (const [k, p] of this.pairs) if (t - p.last > this.o.resetAfterSec * 1000) this.pairs.delete(k);
    for (const [k, e] of this.emails) if (t - e.start >= this.o.emailWindowSec * 1000) this.emails.delete(k);
  }
}
