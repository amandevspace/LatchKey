import { defineConfig } from "tsup";
export default defineConfig({ entry: ["src/server.ts", "src/migrate-cli.ts"], format: ["esm"], target: "node20", outDir: "dist", clean: true, noExternal: ["@latchkey/shared"] });
