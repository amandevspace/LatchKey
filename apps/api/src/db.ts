import pg from "pg";

export type Db = pg.Pool | pg.PoolClient;
export const createPool = (url: string, max = 10) => new pg.Pool({ connectionString: url, max });
export async function withTx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("begin"); const r = await fn(c); await c.query("commit"); return r; }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}
export const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === "23505";
