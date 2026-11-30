import crypto from "node:crypto";
import fs from "node:fs";
import yauzl from "yauzl";
import { manifestSchema, REQUIRED_PACKAGE_FILES, type ResourceType } from "@latchkey/shared";
import type { z } from "zod";
import { AppError } from "../errors.js";

export const LIMITS = { zipBytes: 50 * 1024 * 1024, entries: 2000, fileBytes: 50 * 1024 * 1024, totalBytes: 200 * 1024 * 1024, ratio: 200, ratioMinBytes: 1024 * 1024, manifestBytes: 64 * 1024 } as const;
const BLOCKED = /\.(exe|dll|msi|bat|cmd|com|scr|dmg|app|so|dylib|jar|apk|ps1|vbs)$/i;
export interface PackageReport {
  ok: true; entryCount: number; uncompressedBytes: number; manifest: z.infer<typeof manifestSchema>;
  required: Record<keyof typeof REQUIRED_PACKAGE_FILES, boolean>; warnings: string[];
}
const invalid = (message: string, problems: string[] = [message]) => new AppError("INVALID_PACKAGE", message, problems.map((m) => ({ path: "package", message: m })));
const openZip = (f: string) => new Promise<yauzl.ZipFile>((ok, no) => yauzl.open(f, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true }, (e, z) => (e ? no(e) : ok(z))));
const sha256 = (f: string) => new Promise<string>((ok, no) => { const h = crypto.createHash("sha256"); fs.createReadStream(f).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", no); });

/**
 * Validates an uploaded resource package WITHOUT extracting it: the archive is only read through its central directory
 * (plus the small manifest). Limits use the sizes the archive declares; nothing is ever written to an application directory.
 */
export async function validatePackage(file: string, expect: { version: string; resourceType: ResourceType }) {
  const stat = await fs.promises.stat(file);
  if (stat.size > LIMITS.zipBytes) throw invalid("The package is larger than 50 MB.");
  const fh = await fs.promises.open(file, "r"), sig = Buffer.alloc(4);
  try { await fh.read(sig, 0, 4, 0); } finally { await fh.close(); }
  if (stat.size < 22 || !(sig[0] === 0x50 && sig[1] === 0x4b && sig[2] === 0x03 && sig[3] === 0x04)) throw invalid("The upload is not a ZIP file (missing ZIP signature).");
  let zip: yauzl.ZipFile;
  try { zip = await openZip(file); } catch { throw invalid("The ZIP cannot be read, or it contains unsafe paths (traversal, absolute or backslash paths)."); }
  try {
    const entries = await new Promise<yauzl.Entry[]>((ok, no) => { const l: yauzl.Entry[] = []; zip.on("error", no); zip.on("end", () => ok(l));
      zip.on("entry", (e) => { l.push(e); if (l.length > LIMITS.entries) return no(invalid(`The ZIP has more than ${LIMITS.entries} entries.`)); zip.readEntry(); }); zip.readEntry(); })
      .catch((e) => { throw e instanceof AppError ? e : invalid(/relative path|absolute path|invalid characters/i.test(String(e?.message)) ? "The ZIP contains unsafe file paths (traversal, absolute or backslash paths)." : "The ZIP is corrupt."); });
    const problems: string[] = [], seen = new Set<string>(), names = new Set<string>();
    let total = 0;
    for (const e of entries) {
      const n = e.fileName, lower = n.toLowerCase();
      if (/[\u0000-\u001f]/.test(n)) problems.push("An entry name contains control characters.");
      if (seen.has(lower)) problems.push(`Duplicate entry name: ${n}`); seen.add(lower); names.add(n);
      if (e.isEncrypted()) problems.push(`Encrypted entry: ${n}`);
      if (((e.externalFileAttributes >>> 16) & 0xf000) === 0xa000) problems.push(`Symbolic link entries are not allowed: ${n}`);
      if (n.endsWith("/")) continue;
      if (BLOCKED.test(n)) problems.push(`Executable or native binary files are not allowed: ${n}`);
      if (e.uncompressedSize > LIMITS.fileBytes) problems.push(`${n} is larger than 50 MB uncompressed.`);
      if (e.uncompressedSize > LIMITS.ratioMinBytes && e.compressedSize > 0 && e.uncompressedSize / e.compressedSize > LIMITS.ratio) problems.push(`${n} has a suspicious compression ratio.`);
      total += e.uncompressedSize;
    }
    if (total > LIMITS.totalBytes) problems.push("The ZIP is larger than 200 MB uncompressed.");
    const required = {} as PackageReport["required"];
    for (const [key, name] of Object.entries(REQUIRED_PACKAGE_FILES) as [keyof typeof REQUIRED_PACKAGE_FILES, string][]) {
      const e = entries.find((x) => x.fileName === name);
      required[key] = !!e && e.uncompressedSize > 0;
      if (!required[key]) problems.push(`${name} is required at the package root${e ? " and must not be empty" : ""}.`);
    }
    let manifest: PackageReport["manifest"] | undefined;
    const me = entries.find((x) => x.fileName === REQUIRED_PACKAGE_FILES.manifest);
    if (me && me.uncompressedSize > LIMITS.manifestBytes) problems.push("manifest.json is larger than 64 KB.");
    else if (me && me.uncompressedSize > 0) {
      const text = await new Promise<string>((ok, no) => zip.openReadStream(me, (e, s) => { if (e) return no(e); const c: Buffer[] = []; s.on("data", (d) => c.push(d)); s.on("end", () => ok(Buffer.concat(c).toString("utf8"))); s.on("error", no); })).catch(() => "");
      try {
        const p = manifestSchema.safeParse(JSON.parse(text));
        if (!p.success) problems.push(`manifest.json is invalid: ${p.error.issues[0]?.path.join(".")} ${p.error.issues[0]?.message}`);
        else { manifest = p.data;
          if (p.data.version !== expect.version) problems.push(`manifest.json version (${p.data.version}) does not match the declared version (${expect.version}).`);
          if (p.data.resourceType !== expect.resourceType) problems.push(`manifest.json resourceType (${p.data.resourceType}) does not match the resource (${expect.resourceType}).`); }
      } catch { problems.push("manifest.json is not valid JSON."); }
    }
    if (problems.length || !manifest) throw invalid(problems[0] ?? "The package is invalid.", problems);
    const warnings = names.has("PROVENANCE.md") ? [] : ["PROVENANCE.md is not in the package (recommended; the approved provenance record is what the platform relies on)."];
    const report: PackageReport = { ok: true, entryCount: entries.length, uncompressedBytes: total, manifest, required, warnings };
    return { report, sha256: await sha256(file), size: stat.size };
  } finally { zip.close(); }
}
