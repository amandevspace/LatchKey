import zlib from "node:zlib";
export interface ZEntry { name: string; data?: Buffer | string; encrypted?: boolean; symlink?: boolean; dir?: boolean; store?: boolean }
/** Minimal ZIP writer for tests: full control over flags, attributes and names (no dependency). */
export function buildZip(entries: ZEntry[]): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name + (e.dir && !e.name.endsWith("/") ? "/" : "")), raw = Buffer.from(e.data ?? ""), method = e.store || e.dir ? 0 : 8, data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const flags = 0x800 | (e.encrypted ? 1 : 0), crc = zlib.crc32(raw), local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(((e.symlink ? 0o120777 : e.dir ? 0o040755 : 0o100644) << 16) >>> 0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, name); offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
export const manifest = (o: Record<string, unknown> = {}) => JSON.stringify({ name: "Test Resource", version: "1.0.0", resourceType: "component", framework: "nextjs", styling: "tailwind", language: "typescript", dependencies: { react: "19" }, ...o });
/** A package that passes validation. Override or drop files to create specific defects. */
export const goodPackage = (o: { version?: string; type?: string; drop?: string[]; extra?: ZEntry[]; manifestOverrides?: Record<string, unknown> } = {}) => buildZip([
  { name: "manifest.json", data: manifest({ version: o.version ?? "1.0.0", resourceType: o.type ?? "component", ...o.manifestOverrides }) },
  { name: "README.md", data: "# Test\nInstall and use." }, { name: "LICENSE.md", data: "License terms for this resource." }, { name: "THIRD_PARTY_ASSETS.md", data: "None." },
  { name: "src/index.tsx", data: "export const X = () => null;" }, ...(o.extra ?? []),
].filter((e) => !(o.drop ?? []).includes(e.name)));
