import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import fs from "node:fs";
import os from "node:os";
import { createApp } from "../src/app.js";
import { createPreviewApp } from "../src/preview.js";
import { LocalDiskStorage } from "../src/storage/index.js";
import { loadConfig } from "../src/config.js";
import { createPool } from "../src/db.js";
import { dispatchPending } from "../src/email/outbox.js";
import type { Mailer, Message } from "../src/email/mailer.js";
import { createLogger } from "../src/logger.js";
import { runMigrations } from "../src/migrate.js";

/** The one supported PostgreSQL major version (docker-compose, CI and docs use the same). */
export const SUPPORTED_PG_MAJOR = 17;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");
export class MemoryMailer implements Mailer { sent: Message[] = []; async send(m: Message) { this.sent.push(m); } }

export const APP_ORIGIN = "http://localhost:3000";
/** Test HTTP client with a cookie jar. It sends Origin like a browser does; set `origin = null` to simulate a non-browser caller. */
export class Client {
  sid = "";
  origin: string | null = APP_ORIGIN;
  follow = true; // set false to observe redirects
  constructor(private base: string) {}
  async req(method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...headers };
    if (this.sid) h.cookie = this.sid;
    if (this.origin && method !== "GET" && method !== "HEAD" && !Object.keys(h).some((k) => k.toLowerCase() === "origin")) h.Origin = this.origin;
    const isForm = body instanceof FormData;
    if (body !== undefined && !isForm) h["content-type"] = "application/json";
    const r = await fetch(this.base + p, { method, headers: h, redirect: this.follow ? "follow" : "manual", body: body === undefined ? undefined : isForm || typeof body === "string" ? (body as FormData | string) : JSON.stringify(body) });
    const sc = r.headers.get("set-cookie");
    if (sc?.startsWith("sid=")) this.sid = sc.split(";")[0] === "sid=" ? "" : sc.split(";")[0]!;
    const j = (r.headers.get("content-type") ?? "").includes("json") ? await r.json() : null;
    return { status: r.status, j: j as any, headers: r.headers };
  }
  get(p: string) { return this.req("GET", p); }
  upload(p: string, fields: Record<string, string>, file?: Buffer, name = "package.zip") { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); if (file) f.set("file", new Blob([new Uint8Array(file)]), name); return this.req("POST", p, f); }
  send(method: string, p: string, fields: Record<string, string>, file?: Buffer, name = "file.bin") { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); if (file) f.set("file", new Blob([new Uint8Array(file)]), name); return this.req(method, p, f); }
  put(p: string, b: unknown) { return this.req("PUT", p, b); }
  patch(p: string, b: unknown) { return this.req("PATCH", p, b); }
  post(p: string, b?: unknown, h?: Record<string, string>) { return this.req("POST", p, b ?? {}, h); }
}

export async function createTestDb() {
  const adminUrl = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
  const name = "lk_test_" + crypto.randomBytes(5).toString("hex");
  const admin = new pg.Pool({ connectionString: adminUrl, max: 1 });
  await admin.query(`create database ${name}`);
  const u = new URL(adminUrl); u.pathname = "/" + name;
  const pool = createPool(u.toString());
  const drop = async () => { // wait for backends to exit instead of force-killing them (force-kill makes live clients emit errors)
    await pool.end();
    for (let i = 0; ; i++) {
      try { await admin.query(`drop database if exists ${name}`); break; }
      catch (e) { if ((e as { code?: string }).code !== "55006" || i > 100) throw e; await new Promise((r) => setTimeout(r, 50)); }
    }
    await admin.end();
  };
  return { url: u.toString(), pool, drop };
}

export async function startTestApp(env: Record<string, string> = {}, opts: { storage?: import("../src/storage/index.js").StorageProvider } = {}) {
  const db = await createTestDb();
  await runMigrations(db.pool, MIGRATIONS);
  const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: db.url, SESSION_SECRET: "x".repeat(32), APP_URL: "http://localhost:3000", TRUST_PROXY: "1", LOG_LEVEL: "error", ...env });
  const logger = createLogger("error"), mailer = new MemoryMailer();
  const clock = { t: Date.now() }; // the login throttle reads this clock, so tests can fast-forward through backoff delays
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "lk-store-")), storage = opts.storage ?? new LocalDiskStorage(storageDir, config.sessionSecret);
  const server = createApp({ config, pool: db.pool, logger, migrationsDir: MIGRATIONS, storage, now: () => clock.t }).listen(0);
  const previewServer = createPreviewApp({ config, pool: db.pool, logger }).listen(0), previewBase = `http://localhost:${(previewServer.address() as { port: number }).port}`;
  const base = `http://localhost:${(server.address() as { port: number }).port}`;
  let n = 0;
  const signup = async (over: Record<string, unknown> = {}) => {
    const c = new Client(base), email = (over.email as string | undefined) ?? `user${++n}@x.com`;
    const r = await c.post("/api/auth/signup", { name: "User", password: "password123", ...over, email });
    if (r.status !== 201) throw new Error("signup failed: " + JSON.stringify(r.j));
    return Object.assign(c, { email, id: r.j.user.id as string });
  };
  const flush = () => dispatchPending(db.pool, mailer, logger);
  const lastLinkToken = (to: string, kind: "verify-email" | "reset-password") => { const msg = [...mailer.sent].reverse().find((m) => m.to === to && m.text.includes(`/${kind}?token=`)); const m = msg!.text.match(/token=([\w%-]+)/); return decodeURIComponent(m![1]!); };
  return { ...db, base, previewBase, storage, storageDir, config, logger, mailer, clock, client: () => new Client(base), signup, flush, lastLinkToken,
    close: async () => { server.close(); previewServer.close(); fs.rmSync(storageDir, { recursive: true, force: true }); await db.drop(); } };
}
