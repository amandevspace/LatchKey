import { z } from "zod";
import fs from "node:fs";
import path from "node:path";

function loadEnvFile() {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ];
  const envFile = candidates.find((candidate) => fs.existsSync(candidate));
  if (!envFile) return;

  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    const value = rawValue.replace(/^(['"])(.*)\1$/, "$2");
    process.env[key] = value;
  }
}

loadEnvFile();

const csv = z.string().optional().transform((s) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : []));
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters").optional(),
  APP_URL: z.string().url().default("http://localhost:3000"),
  ALLOWED_ORIGINS: csv,
  ADMIN_EMAIL: z.preprocess((v) => v === "" ? undefined : v, z.string().email().optional()),
  ADMIN_PASSWORD: z.preprocess((v) => v === "" ? undefined : v, z.string().optional()),
  EMAIL_PROVIDER: z.enum(["console"]).default("console"),
  EMAIL_PROVIDER_KEY: z.string().optional(),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  SESSION_IDLE_DAYS: z.coerce.number().int().positive().default(14),
  TRUST_PROXY: z.string().optional(),
  PREVIEW_ORIGIN: z.string().url().default("http://localhost:4001"),
  PREVIEW_PORT: z.coerce.number().int().default(4001),
  STORAGE_PROVIDER: z.enum(["local", "r2"]).default("local"),
  R2_ACCOUNT_ID: z.string().optional(), R2_ENDPOINT: z.string().url().optional(), R2_ACCESS_KEY_ID: z.string().optional(), R2_SECRET_ACCESS_KEY: z.string().optional(), R2_BUCKET_NAME: z.string().optional(),
  DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
  STORAGE_LOCAL_DIR: z.string().default("./storage-dev"),
  AUTO_MIGRATE: z.enum(["true", "false"]).optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});
export type Config = ReturnType<typeof loadConfig>;
export class ConfigError extends Error {}
/**
 * How Express derives req.ip (used by IP throttling, session IP hashes and abuse limits):
 *  false (default)        req.ip is the TCP peer. X-Forwarded-For is ignored. Correct only with no reverse proxy in front.
 *  N (integer 1 to 10)    trust N proxy hops: req.ip is the Nth address from the RIGHT of X-Forwarded-For; anything to its
 *                         left is client-controlled and ignored. Use the exact number of proxies you operate.
 *  loopback|linklocal|uniquelocal or IPs/CIDRs (comma separated)   trust only those proxy addresses.
 *  "true" is rejected: it trusts every client-supplied value, so anyone could pick their own IP.
 */
const PROXY_TOKEN = /^(?:loopback|linklocal|uniquelocal|(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]+)(?:\/\d{1,3})?)$/i;
export function parseTrustProxy(v: string | undefined): false | number | string[] {
  const s = (v ?? "").trim().toLowerCase();
  if (s === "" || s === "false") return false;
  if (s === "true") throw new ConfigError("TRUST_PROXY=true would trust any client-supplied X-Forwarded-For; set a hop count such as 1, or trusted proxy addresses/CIDRs");
  if (/^\d+$/.test(s)) { const n = Number(s); if (n < 1 || n > 10) throw new ConfigError("TRUST_PROXY hop count must be between 1 and 10"); return n; }
  const list = s.split(",").map((x) => x.trim()).filter(Boolean);
  if (!list.length || !list.every((x) => PROXY_TOKEN.test(x))) throw new ConfigError(`TRUST_PROXY "${v}" is not a hop count, a keyword (loopback, linklocal, uniquelocal) or a list of IPs/CIDRs`);
  return list;
}
function normalizeOrigin(v: string) {
  let u: URL; try { u = new URL(v); } catch { throw new ConfigError(`Invalid origin "${v}" in APP_URL or ALLOWED_ORIGINS`); }
  if (!/^https?:$/.test(u.protocol)) throw new ConfigError(`Origin "${v}" must use http or https`);
  return u.origin;
}

export function loadConfig(env: Record<string, string | undefined> = process.env) {
  const p = schema.safeParse(env);
  if (!p.success) throw new ConfigError(p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const c = p.data, prod = c.NODE_ENV === "production", problems: string[] = [];
  if (prod && !c.SESSION_SECRET) problems.push("SESSION_SECRET is required in production");
  if (prod && c.EMAIL_PROVIDER === "console") problems.push("EMAIL_PROVIDER=console is not allowed in production (no real email provider is implemented yet)");
  if (prod && c.STORAGE_PROVIDER === "local") problems.push("STORAGE_PROVIDER=local is not allowed in production; use STORAGE_PROVIDER=r2 with private bucket credentials");
  if (c.STORAGE_PROVIDER === "r2") for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"] as const) if (!c[k]) problems.push(`${k} is required when STORAGE_PROVIDER=r2`);
  if (c.STORAGE_PROVIDER === "r2" && !c.R2_ENDPOINT && !c.R2_ACCOUNT_ID) problems.push("R2_ACCOUNT_ID (or R2_ENDPOINT) is required when STORAGE_PROVIDER=r2");
  if (prod && new URL(c.PREVIEW_ORIGIN).protocol !== "https:") problems.push("PREVIEW_ORIGIN must be https in production");
  if (prod && new URL(c.APP_URL).protocol !== "https:") problems.push("APP_URL must be https in production");
  if (problems.length) throw new ConfigError(problems.join("; "));
  const allowed = [...new Set([c.APP_URL, ...c.ALLOWED_ORIGINS].map(normalizeOrigin))], preview = normalizeOrigin(c.PREVIEW_ORIGIN);
  if (allowed.includes(preview)) throw new ConfigError("PREVIEW_ORIGIN must be a different origin from APP_URL and ALLOWED_ORIGINS, so preview code can never run on an origin that holds cookies or calls the API");
  return {
    env: c.NODE_ENV, isProd: prod, isTest: c.NODE_ENV === "test", port: c.PORT, databaseUrl: c.DATABASE_URL,
    sessionSecret: c.SESSION_SECRET ?? "dev-only-secret-dev-only-secret-0000", appUrl: c.APP_URL,
    allowedOrigins: allowed,
    adminEmail: c.ADMIN_EMAIL, adminPassword: c.ADMIN_PASSWORD, emailProvider: c.EMAIL_PROVIDER,
    previewOrigin: normalizeOrigin(c.PREVIEW_ORIGIN), previewPort: c.PREVIEW_PORT, storageProvider: c.STORAGE_PROVIDER, storageLocalDir: c.STORAGE_LOCAL_DIR, downloadTtlSeconds: c.DOWNLOAD_URL_TTL_SECONDS,
    r2: c.STORAGE_PROVIDER === "r2" ? { endpoint: c.R2_ENDPOINT ?? `https://${c.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, bucket: c.R2_BUCKET_NAME!, accessKeyId: c.R2_ACCESS_KEY_ID!, secretAccessKey: c.R2_SECRET_ACCESS_KEY! } : null,
    trustProxy: parseTrustProxy(c.TRUST_PROXY), sessionTtlDays: c.SESSION_TTL_DAYS, sessionIdleDays: c.SESSION_IDLE_DAYS,
    autoMigrate: c.AUTO_MIGRATE ? c.AUTO_MIGRATE === "true" : !prod, logLevel: c.LOG_LEVEL,
  };
}
