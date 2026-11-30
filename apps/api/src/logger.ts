const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
export type Level = keyof typeof LEVELS;
const SENSITIVE = /pass|token|secret|authorization|cookie|signature|api[-_]?key|session/i;

export function scrub(v: unknown, depth = 0): unknown {
  if (v instanceof Error) return { name: v.name, message: v.message, stack: v.stack };
  if (v && typeof v === "object") {
    if (depth > 4) return "[depth]";
    if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SENSITIVE.test(k) ? "[redacted]" : scrub(x, depth + 1)]));
  }
  return v;
}
export interface Logger { debug(m: string, f?: object): void; info(m: string, f?: object): void; warn(m: string, f?: object): void; error(m: string, f?: object): void }
export function createLogger(level: Level = "info", sink: (line: string) => void = (l) => process.stdout.write(l + "\n")): Logger {
  const log = (lv: Level, msg: string, fields: object = {}) => {
    if (LEVELS[lv] < LEVELS[level]) return;
    sink(JSON.stringify({ ts: new Date().toISOString(), level: lv, msg, ...(scrub(fields) as object) }));
  };
  return { debug: (m, f) => log("debug", m, f), info: (m, f) => log("info", m, f), warn: (m, f) => log("warn", m, f), error: (m, f) => log("error", m, f) };
}
