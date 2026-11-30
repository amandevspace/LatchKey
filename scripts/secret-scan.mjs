// Basic secret scan: high-confidence patterns only. It is a tripwire, not a replacement for a full scanner such as gitleaks.
import fs from "node:fs";
import path from "node:path";

const PATTERNS = {
  "private key": /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
  "AWS access key id": /\bAKIA[0-9A-Z]{16}\b/,
  "Stripe live key": /\bsk_live_[0-9a-zA-Z]{16,}\b/,
  "Slack token": /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
  "GitHub token": /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  "Google API key": /\bAIza[0-9A-Za-z_-]{35}\b/,
  "Cloudflare/R2 style 40-hex secret assigned to a key variable": /\b(?:R2_SECRET_ACCESS_KEY|LEMONSQUEEZY_API_KEY|SESSION_SECRET)\s*=\s*(?!replace-with)[A-Za-z0-9+/_-]{32,}\s*$/m,
};
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "coverage"]);
const SKIP_FILES = new Set(["package-lock.json", "secret-scan.mjs"]);
const hits = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); continue; }
    if (SKIP_FILES.has(e.name) || fs.statSync(p).size > 1_000_000) continue;
    const text = fs.readFileSync(p, "utf8");
    for (const [name, re] of Object.entries(PATTERNS)) if (re.test(text)) hits.push(`${p}: possible ${name}`);
  }
})(process.cwd());
if (hits.length) { console.error("Secret scan FAILED:\n" + hits.join("\n")); process.exit(1); }
console.log("Secret scan: no high-confidence secrets found.");
