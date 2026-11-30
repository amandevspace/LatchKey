import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: ".", testMatch: "*.spec.ts", timeout: 60_000, retries: 0, reporter: [["list"], ["html", { open: "never" }]], use: { baseURL: process.env.E2E_WEB_URL ?? "http://localhost:3000", trace: "retain-on-failure" } });
