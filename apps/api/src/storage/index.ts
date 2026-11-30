import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface PresignOptions { expiresSeconds: number; filename?: string; contentType?: string; inline?: boolean }
/**
 * Private object storage. Objects are NEVER reachable by a predictable public URL: the only way to read one is a short-lived
 * signed URL created by presignGet() after the application has authorized the request.
 */
export interface StorageProvider {
  readonly kind: "local" | "r2";
  put(key: string, sourceFile: string, opts?: { contentType?: string }): Promise<void>;
  /** Resolves true/false for present/absent and THROWS when storage itself is unreachable (so callers can tell an outage from a missing file). */
  exists(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  presignGet(key: string, opts: PresignOptions): Promise<{ url: string; expiresAt: Date }>;
  /** Throws when the storage backend cannot be used. Used at startup and by /ready. */
  ready(): Promise<void>;
}
export const safeFilename = (n: string) => n.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "download";
export const safeKey = (key: string) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(key) || key.split("/").some((p) => p === ".." || p === "." || p === "")) throw new Error(`unsafe storage key: ${key}`);
  return key;
};

/**
 * IMPLEMENTATION STATUS: DEVELOPMENT ONLY. Files on local disk, "signed" with an HMAC and served by the API's own /api/dev-storage route.
 * Production configuration refuses it.
 */
export class LocalDiskStorage implements StorageProvider {
  readonly kind = "local" as const;
  private root: string;
  constructor(root: string, private secret: string) { fs.mkdirSync(root, { recursive: true }); this.root = path.resolve(root); }
  private file(key: string) { const f = path.resolve(this.root, safeKey(key)); if (!f.startsWith(this.root + path.sep)) throw new Error("storage key escapes the root"); return f; }
  async put(key: string, sourceFile: string) {
    const dest = this.file(key); await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.${Date.now()}.part`;
    await fs.promises.copyFile(sourceFile, tmp); await fs.promises.rename(tmp, dest); // never expose a half-written object
  }
  async exists(key: string) { try { return (await fs.promises.stat(this.file(key))).isFile(); } catch { return false; } }
  async remove(key: string) { await fs.promises.rm(this.file(key), { force: true }); }
  async ready() { await fs.promises.access(this.root, fs.constants.W_OK); }
  async presignGet(key: string, o: PresignOptions) {
    const expiresAt = new Date(Date.now() + o.expiresSeconds * 1000), body = Buffer.from(JSON.stringify({ k: key, e: expiresAt.getTime(), f: o.filename, c: o.contentType, i: !!o.inline })).toString("base64url");
    return { url: `/api/dev-storage/${body}.${crypto.createHmac("sha256", this.secret).update(body).digest("base64url")}`, expiresAt };
  }
  /** Used by the development-only route that stands in for a storage provider's signed URLs. */
  resolve(token: string) {
    const [body, sig] = token.split("."); if (!body || !sig) return null;
    const want = crypto.createHmac("sha256", this.secret).update(body).digest("base64url");
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    try { const d = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); return d.e > Date.now() ? { file: this.file(d.k), filename: d.f as string | undefined, contentType: d.c as string | undefined, inline: !!d.i } : null; } catch { return null; }
  }
}
