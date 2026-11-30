import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppError } from "../src/errors.js";
import { validatePackage } from "../src/resources/package-validator.js";
import { buildZip, goodPackage, manifest } from "./zip.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-")); let n = 0;
const write = (b: Buffer | string) => { const f = path.join(dir, `p${++n}.zip`); fs.writeFileSync(f, b); return f; };
const expectV = { version: "1.0.0", resourceType: "component" as const };
const bad = async (b: Buffer | string, re: RegExp, expect = expectV) => { const e = await validatePackage(write(b), expect).then(() => null, (x) => x); assert.ok(e instanceof AppError, "expected an AppError"); assert.equal(e.code, "INVALID_PACKAGE"); assert.match(JSON.stringify([e.message, e.details]), re); };
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a valid package passes and reports its checksum, files and warnings", async () => {
  const r = await validatePackage(write(goodPackage()), expectV);
  assert.equal(r.report.ok, true); assert.equal(r.sha256.length, 64); assert.equal(r.report.manifest.version, "1.0.0");
  assert.deepEqual(r.report.required, { manifest: true, readme: true, license: true, thirdPartyAssets: true }); assert.match(r.report.warnings[0]!, /PROVENANCE\.md/);
  assert.equal((await validatePackage(write(goodPackage({ extra: [{ name: "PROVENANCE.md", data: "made by hand" }] })), expectV)).report.warnings.length, 0);
});
test("the ZIP signature, size and structure are checked", async () => {
  await bad("this is not a zip file at all, just text", /ZIP signature/); await bad(Buffer.alloc(10), /ZIP/);
  await bad(Buffer.concat([goodPackage().subarray(0, 100)]), /cannot be read|corrupt/);
  await bad(buildZip(Array.from({ length: 2001 }, (_, i) => ({ name: `f${i}.txt`, data: "x" }))), /more than 2000/);
});
test("required files are enforced at the package root, and may not be empty", async () => {
  for (const f of ["manifest.json", "README.md", "LICENSE.md", "THIRD_PARTY_ASSETS.md"]) await bad(goodPackage({ drop: [f] }), new RegExp(f.replace(".", "\\.") + " is required"));
  await bad(buildZip([{ name: "manifest.json", data: manifest() }, { name: "README.md", data: "" }, { name: "LICENSE.md", data: "x" }, { name: "THIRD_PARTY_ASSETS.md", data: "x" }]), /README\.md is required.*must not be empty/);
  await bad(buildZip([{ name: "pkg/manifest.json", data: manifest() }, { name: "pkg/README.md", data: "x" }, { name: "pkg/LICENSE.md", data: "x" }, { name: "pkg/THIRD_PARTY_ASSETS.md", data: "x" }]), /required at the package root/);
});
test("the manifest must be valid JSON, match the schema, and agree with the declared version and resource type", async () => {
  await bad(buildZip([{ name: "manifest.json", data: "{not json" }, { name: "README.md", data: "x" }, { name: "LICENSE.md", data: "x" }, { name: "THIRD_PARTY_ASSETS.md", data: "x" }]), /not valid JSON/);
  await bad(goodPackage({ manifestOverrides: { framework: "NOT VALID!" } }), /manifest\.json is invalid/);
  await bad(goodPackage({ version: "2.0.0" }), /does not match the declared version \(1\.0\.0\)/);
  await bad(goodPackage({ type: "effect" }), /does not match the resource \(component\)/);
  await bad(goodPackage({ extra: [{ name: "x", data: "" }], manifestOverrides: { name: "x".repeat(200000) } }), /larger than 64 KB/);
});
test("path traversal, absolute and backslash paths are rejected without extracting anything", async () => {
  for (const name of ["../evil.txt", "src/../../evil.txt", "/etc/passwd", "C:\\win\\evil.txt", "src\\evil.txt"]) await bad(goodPackage({ extra: [{ name, data: "x" }] }), /unsafe file paths|cannot be read/);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => !f.endsWith(".zip")), []); // nothing was written next to the uploads
});
test("encrypted entries, symlinks, executables, duplicates and control characters are rejected", async () => {
  await bad(goodPackage({ extra: [{ name: "secret.bin", data: "x", encrypted: true }] }), /Encrypted entry/);
  await bad(goodPackage({ extra: [{ name: "link", data: "/etc/passwd", symlink: true }] }), /Symbolic link/);
  for (const f of ["setup.exe", "lib/native.dll", "tool.BAT", "app.jar", "x.so", "run.ps1"]) await bad(goodPackage({ extra: [{ name: f, data: "MZ" }] }), /Executable or native binary/);
  await bad(goodPackage({ extra: [{ name: "src/a.txt", data: "1" }, { name: "SRC/A.txt", data: "2" }] }), /Duplicate entry name/);
  await bad(goodPackage({ extra: [{ name: "bad\u0001name.txt", data: "x" }] }), /control characters/);
});
test("compression bombs are rejected by ratio and by size", async () => {
  await bad(goodPackage({ extra: [{ name: "big.bin", data: Buffer.alloc(8 * 1024 * 1024) }] }), /suspicious compression ratio/);
  const small = await validatePackage(write(goodPackage({ extra: [{ name: "zeros.txt", data: Buffer.alloc(500_000) }] })), expectV); // highly compressible but under the 1 MB floor
  assert.equal(small.report.ok, true);
  await bad(goodPackage({ extra: [{ name: "huge.txt", data: Buffer.alloc(51 * 1024 * 1024, "a"), store: true }] }), /larger than 50 MB|larger than 50 MB uncompressed/);
});
test("every problem is reported together, not just the first", async () => {
  const e = await validatePackage(write(goodPackage({ drop: ["README.md", "LICENSE.md"], extra: [{ name: "a.exe", data: "x" }] })), expectV).then(() => null, (x) => x as AppError);
  assert.ok(e!.details!.length >= 3);
});
