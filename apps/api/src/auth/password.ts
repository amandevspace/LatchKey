import argon2 from "argon2";

// argon2id at OWASP's minimum recommended cost (19 MiB, 2 iterations, 1 lane). Raise as hardware allows.
const OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (p: string) => argon2.hash(p, OPTS);
export async function verifyPassword(hash: string, p: string) { try { return await argon2.verify(hash, p); } catch { return false; } }
let dummy: Promise<string> | undefined;
/** Spend the same time as a real check so unknown or disabled accounts can't be detected by timing. */
export async function burnPasswordCheck(p: string) { dummy ??= hashPassword("not-a-real-password"); await verifyPassword(await dummy, p); }
