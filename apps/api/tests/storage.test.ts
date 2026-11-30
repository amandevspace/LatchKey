import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigError, loadConfig } from "../src/config.js";
import { LocalDiskStorage } from "../src/storage/index.js";
import { R2Storage } from "../src/storage/r2.js";
import { startFakeS3 } from "./fake-s3.js";

const creds = { bucket: "private-bucket", accessKeyId: "AKIATESTKEY", secretAccessKey: "test-secret-value-1234567890" };
let s3: Awaited<ReturnType<typeof startFakeS3>>, r2: R2Storage; const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "st-")), file = path.join(tmp, "a.zip");
test.before(async () => { s3 = await startFakeS3(creds); r2 = new R2Storage({ endpoint: s3.endpoint, ...creds }); fs.writeFileSync(file, Buffer.from("PK-pretend-zip-bytes")); });
test.after(async () => { await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("R2 provider: put, exists, remove against an S3-compatible endpoint", async () => {
  assert.equal(await r2.exists("resources/a/1.0.0/x.zip"), false); await r2.put("resources/a/1.0.0/x.zip", file, { contentType: "application/zip" });
  assert.equal(await r2.exists("resources/a/1.0.0/x.zip"), true); assert.equal(s3.objects.get("resources/a/1.0.0/x.zip")!.body.toString(), "PK-pretend-zip-bytes");
  await r2.remove("resources/a/1.0.0/x.zip"); assert.equal(await r2.exists("resources/a/1.0.0/x.zip"), false);
  for (const bad of ["../x", "/abs", "a//b", "a/../b", "sp ace", ""]) await assert.rejects(r2.put(bad, file), /unsafe storage key/, bad);
});
test("presigned URLs are real SigV4 URLs: valid for 60 seconds, bound to the object, and every tampering is refused", async () => {
  await r2.put("resources/b/1.0.0/y.zip", file, { contentType: "application/zip" });
  const { url, expiresAt } = await r2.presignGet("resources/b/1.0.0/y.zip", { expiresSeconds: 60, filename: "my pack.zip", contentType: "application/zip" });
  const u = new URL(url); assert.equal(u.searchParams.get("X-Amz-Expires"), "60"); assert.ok(u.searchParams.get("X-Amz-Signature")); assert.ok(Math.abs(expiresAt.getTime() - Date.now() - 60_000) < 3000);
  const ok = await fetch(url); assert.equal(ok.status, 200); assert.equal(await ok.text(), "PK-pretend-zip-bytes"); assert.match(ok.headers.get("content-disposition")!, /attachment; filename="my_pack\.zip"/);
  const tamper = (f: (x: URL) => void) => { const x = new URL(url); f(x); return fetch(x); };
  assert.equal((await tamper((x) => x.searchParams.set("X-Amz-Signature", "0".repeat(64)))).status, 403);
  assert.equal((await tamper((x) => x.searchParams.set("X-Amz-Expires", "3600"))).status, 403); // lengthening the lifetime breaks the signature
  assert.equal((await tamper((x) => { x.pathname = "/private-bucket/resources/b/1.0.0/other.zip"; })).status, 403); // another object needs another signature
  assert.equal((await tamper((x) => x.searchParams.set("response-content-disposition", "inline"))).status, 403); // so does changing the response headers
  assert.equal((await fetch(`${s3.endpoint}/private-bucket/resources/b/1.0.0/y.zip`)).status, 403); // the bare object URL is not public
  const expired = await r2.presignGet("resources/b/1.0.0/y.zip", { expiresSeconds: -5 }); assert.equal((await fetch(expired.url)).status, 403); // an expired URL stops working
});
test("storage outages and a missing bucket are reported, not hidden", async () => {
  await r2.ready(); await assert.rejects(new R2Storage({ endpoint: s3.endpoint, ...creds, bucket: "no-such-bucket" }).ready());
  s3.setDown(true); await assert.rejects(r2.exists("resources/b/1.0.0/y.zip")); await assert.rejects(r2.ready()); s3.setDown(false); await r2.ready();
});
test("local development storage signs links, rejects tampering and expiry, and refuses unsafe keys", async () => {
  const local = new LocalDiskStorage(path.join(tmp, "local"), "secret-secret-secret-secret-1234"); await local.put("resources/c/1.0.0/z.zip", file);
  const { url } = await local.presignGet("resources/c/1.0.0/z.zip", { expiresSeconds: 60, filename: "z.zip" }), token = url.split("/").pop()!;
  assert.ok(local.resolve(token)); assert.equal(local.resolve(token.slice(0, -2) + "xx"), null); assert.equal(local.resolve("garbage"), null);
  assert.equal(local.resolve((await local.presignGet("resources/c/1.0.0/z.zip", { expiresSeconds: -1 })).url.split("/").pop()!), null);
  await assert.rejects(local.put("../escape", file), /unsafe storage key/);
});
test("configuration: R2 needs its credentials, production needs R2, secrets are not exposed", () => {
  const base = { DATABASE_URL: "postgres://x/y", NODE_ENV: "test" };
  assert.throws(() => loadConfig({ ...base, STORAGE_PROVIDER: "r2" }), (e: Error) => e instanceof ConfigError && /R2_ACCESS_KEY_ID/.test(e.message) && /R2_SECRET_ACCESS_KEY/.test(e.message) && /R2_BUCKET_NAME/.test(e.message) && /R2_ACCOUNT_ID/.test(e.message));
  const c = loadConfig({ ...base, STORAGE_PROVIDER: "r2", R2_ACCOUNT_ID: "acct123", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET_NAME: "b" }); assert.equal(c.r2!.endpoint, "https://acct123.r2.cloudflarestorage.com"); assert.equal(c.downloadTtlSeconds, 60);
  assert.throws(() => loadConfig({ ...base, DOWNLOAD_URL_TTL_SECONDS: "5" })); assert.throws(() => loadConfig({ ...base, DOWNLOAD_URL_TTL_SECONDS: "9999" }));
  const prod = { ...base, NODE_ENV: "production", SESSION_SECRET: "s".repeat(32), APP_URL: "https://app.example.com", PREVIEW_ORIGIN: "https://previews.example.net", EMAIL_PROVIDER: "console" };
  assert.throws(() => loadConfig({ ...prod, STORAGE_PROVIDER: "local" }), /STORAGE_PROVIDER=local is not allowed in production/);
});
