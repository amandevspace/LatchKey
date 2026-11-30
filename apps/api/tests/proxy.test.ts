import test from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig, parseTrustProxy } from "../src/config.js";
import { hmac } from "../src/auth/tokens.js";
import { startTestApp } from "./helpers.js";

test("TRUST_PROXY parsing: safe defaults, hop counts, address lists; 'true' is refused", () => {
  assert.equal(parseTrustProxy(undefined), false); assert.equal(parseTrustProxy("false"), false); assert.equal(parseTrustProxy(""), false);
  assert.equal(parseTrustProxy("1"), 1); assert.equal(parseTrustProxy("2"), 2);
  assert.deepEqual(parseTrustProxy("loopback"), ["loopback"]); assert.deepEqual(parseTrustProxy("10.0.0.0/8, 192.168.1.1, fd00::/8"), ["10.0.0.0/8", "192.168.1.1", "fd00::/8"]);
  for (const bad of ["true", "0", "11", "-1", "yes", "10.0.0.0/8; evil", "not an ip"]) assert.throws(() => parseTrustProxy(bad), ConfigError, bad);
  assert.equal(loadConfig({ DATABASE_URL: "postgres://x/y" }).trustProxy, false);
});
const ipHashes = async (env: Record<string, string>, xffs: string[]) => {
  const t = await startTestApp(env);
  try {
    const out: string[] = [];
    for (const x of xffs) { const c = t.client(); const r = await c.post("/api/auth/signup", { name: "P", email: `p${out.length}@x.com`, password: "password123" }, { "X-Forwarded-For": x }); assert.equal(r.status, 201);
      out.push((await t.pool.query("select ip_hash from sessions where user_id=$1", [r.j.user.id])).rows[0].ip_hash); }
    return { out, secret: t.config.sessionSecret };
  } finally { await t.close(); }
};
test("TRUST_PROXY=false ignores X-Forwarded-For: req.ip is the TCP peer", async () => {
  const { out } = await ipHashes({ TRUST_PROXY: "false" }, ["203.0.113.1", "203.0.113.2"]);
  assert.equal(out[0], out[1]); // a client cannot pick its own IP
});
test("TRUST_PROXY=1 uses the rightmost X-Forwarded-For entry; client-supplied left entries are ignored", async () => {
  const { out, secret } = await ipHashes({ TRUST_PROXY: "1" }, ["203.0.113.1", "6.6.6.6, 203.0.113.5"]);
  assert.equal(out[0], hmac(secret, "203.0.113.1")); assert.equal(out[1], hmac(secret, "203.0.113.5"));
});
test("TRUST_PROXY=2 skips one more hop from the right", async () => {
  const { out, secret } = await ipHashes({ TRUST_PROXY: "2" }, ["6.6.6.6, 198.51.100.9, 203.0.113.5"]);
  assert.equal(out[0], hmac(secret, "198.51.100.9"));
});
