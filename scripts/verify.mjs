// One command that runs the gates and prints an honest summary. Nothing is reported as passed unless it ran and passed here.
import { spawnSync } from "node:child_process";
const run = (cmd) => { const r = spawnSync("npm", ["run", "--silent", cmd], { encoding: "utf8", env: process.env, maxBuffer: 64 * 1024 * 1024 }); return { ok: r.status === 0, out: (r.stdout ?? "") + (r.stderr ?? "") }; };
const num = (out, k) => Number((out.match(new RegExp(`^# ${k} (\\d+)`, "m")) ?? [])[1] ?? NaN);

const results = {};
for (const step of ["secret-scan", "typecheck", "test", "build"]) { results[step] = run(step); if (!results[step].ok) process.stderr.write(`\n--- ${step} output ---\n${results[step].out.split("\n").slice(-40).join("\n")}\n`); }
const t = results.test.out, passed = num(t, "pass"), failed = num(t, "fail");
const mark = (r) => (r.ok ? "PASS" : "FAIL");
console.log(`
Tests:
${Number.isNaN(passed) ? "not run (no TEST_DATABASE_URL or the runner failed to start)" : `${passed} passed\n${failed} failed`}

Typecheck:
${mark(results.typecheck)}

Build:
${mark(results.build)}

Secret scan:
${mark(results["secret-scan"])}

Not covered by this command: dependency audit (run \`npm audit --audit-level=high\`) and the GitHub Actions workflow (not yet executed on GitHub).`);
process.exit(Object.values(results).every((r) => r.ok) ? 0 : 1);
