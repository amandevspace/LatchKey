import crypto from "node:crypto";
import http from "node:http";

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
/**
 * A minimal S3-compatible server for tests (path-style). It stores objects in memory and VERIFIES AWS Signature V4 on
 * presigned GET URLs: signature, expiry and the maximum lifetime. Header-authenticated calls (PUT/HEAD/DELETE) check only the access key id.
 * It is a test double, not R2: it proves our signing and expiry behavior, not Cloudflare's.
 */
export async function startFakeS3(o: { bucket: string; accessKeyId: string; secretAccessKey: string; maxExpires?: number }) {
  const objects = new Map<string, { body: Buffer; contentType: string }>(), log: string[] = []; let down = false;
  const server = http.createServer((req, res) => {
    if (down) return void req.destroy();
    const u = new URL(req.url!, `http://${req.headers.host}`), parts = u.pathname.split("/").filter(Boolean), bucket = parts[0], key = decodeURIComponent(parts.slice(1).join("/"));
    log.push(`${req.method} ${u.pathname}`);
    const err = (status: number, code: string) => { res.statusCode = status; res.setHeader("content-type", "application/xml"); res.end(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`); };
    if (bucket !== o.bucket) return err(404, "NoSuchBucket");
    if (!key) return void (req.method === "HEAD" ? (res.statusCode = 200, res.end()) : err(405, "MethodNotAllowed"));
    if (req.method === "GET") {
      const q = u.searchParams, cred = (q.get("X-Amz-Credential") ?? "").split("/");
      if (q.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256" || cred[0] !== o.accessKeyId || !q.get("X-Amz-Signature")) return err(403, "AccessDenied");
      const date = q.get("X-Amz-Date")!, expires = Number(q.get("X-Amz-Expires")), start = Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), +date.slice(9, 11), +date.slice(11, 13), +date.slice(13, 15));
      if (!(expires > 0) || expires > (o.maxExpires ?? 300)) return err(403, "AccessDenied");
      if (Date.now() > start + expires * 1000) return err(403, "ExpiredToken");
      const query = [...q.entries()].filter(([k]) => k !== "X-Amz-Signature").sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
      const canonical = ["GET", u.pathname, query, `host:${req.headers.host}\n`, q.get("X-Amz-SignedHeaders"), "UNSIGNED-PAYLOAD"].join("\n");
      const scope = cred.slice(1).join("/"), sts = ["AWS4-HMAC-SHA256", date, scope, crypto.createHash("sha256").update(canonical).digest("hex")].join("\n");
      const hm = (k: crypto.BinaryLike | crypto.KeyObject, d: string) => crypto.createHmac("sha256", k).update(d).digest();
      const sig = crypto.createHmac("sha256", hm(hm(hm(hm("AWS4" + o.secretAccessKey, cred[1]!), cred[2]!), cred[3]!), "aws4_request")).update(sts).digest("hex");
      if (sig !== q.get("X-Amz-Signature")) return err(403, "SignatureDoesNotMatch");
      const obj = objects.get(key); if (!obj) return err(404, "NoSuchKey");
      res.setHeader("content-type", q.get("response-content-type") ?? obj.contentType); if (q.get("response-content-disposition")) res.setHeader("content-disposition", q.get("response-content-disposition")!);
      return void res.end(obj.body);
    }
    if (!(req.headers.authorization ?? "").includes(`Credential=${o.accessKeyId}/`)) return err(403, "AccessDenied");
    if (req.method === "PUT") { const c: Buffer[] = []; req.on("data", (d) => c.push(d)); req.on("end", () => { objects.set(key, { body: Buffer.concat(c), contentType: String(req.headers["content-type"] ?? "") }); res.setHeader("ETag", '"x"'); res.end(); }); return; }
    if (req.method === "HEAD") { const obj = objects.get(key); if (!obj) { res.statusCode = 404; return void res.end(); } res.setHeader("content-length", obj.body.length); return void res.end(); }
    if (req.method === "DELETE") { objects.delete(key); res.statusCode = 204; return void res.end(); }
    err(405, "MethodNotAllowed");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  return { endpoint: `http://127.0.0.1:${port}`, objects, log, setDown: (v: boolean) => { down = v; }, close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
