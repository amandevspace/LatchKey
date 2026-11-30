import type { NextConfig } from "next";

const API = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
const prod = process.env.NODE_ENV === "production";
// Images are private objects: /api/.../images/:id redirects to a short-lived signed storage URL, so img-src must allow the storage host.
const imageHosts = (process.env.IMAGE_CSP_SOURCES ?? "https://*.r2.cloudflarestorage.com").split(/[ ,]+/).filter(Boolean);
const previewOrigin = process.env.PREVIEW_ORIGIN ?? "http://localhost:4001";
// NOTE: script-src keeps 'unsafe-inline' because Next.js injects inline bootstrap scripts; nonce-based CSP is a documented hardening step.
const csp = ["default-src 'self'", `script-src 'self' 'unsafe-inline'${prod ? "" : " 'unsafe-eval'"}`, "style-src 'self' 'unsafe-inline'", `img-src 'self' data: ${imageHosts.join(" ")}`, `frame-src ${previewOrigin}`,
  "connect-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join("; ");

const config: NextConfig = {
  poweredByHeader: false,
  // Admin package uploads (up to the API's 50 MB limit) pass through this proxy. Next.js buffers proxied bodies and truncates them at 10 MB by default.
  experimental: { proxyClientMaxBodySize: "60mb" },
  transpilePackages: ["@latchkey/shared"],
  // The browser talks to this origin only; /api is proxied to the Express API, so the session cookie stays host-only and same-origin.
  async rewrites() { return [{ source: "/api/:path*", destination: `${API}/api/:path*` }]; },
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "X-Frame-Options", value: "DENY" },
      ...(prod ? [{ key: "Content-Security-Policy", value: csp }] : [])] }];
  },
};
export default config;
