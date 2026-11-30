import type { Request } from "express";
import type pg from "pg";
import type { Config } from "./config.js";
import type { Logger } from "./logger.js";
import type { StorageProvider } from "./storage/index.js";
import { hmac } from "./auth/tokens.js";
import type { Db } from "./db.js";

export interface Actor { id: string; requestId: string; ipHash?: string }
export interface Services { config: Config; pool: pg.Pool; logger: Logger; storage: StorageProvider }
export const actorOf = (req: Request, cfg: Config): Actor => ({ id: req.user!.id, requestId: req.id, ipHash: req.ip ? hmac(cfg.sessionSecret, req.ip) : undefined });
/** Administrative actions are logged in the same transaction as the change they describe. The table is append-only. */
export const audit = (db: Db, a: Actor, action: string, entityType: string, entityId: string, before?: unknown, after?: unknown) =>
  db.query("insert into admin_audit_logs(admin_id, action, entity_type, entity_id, before, after, request_id, ip_hash) values($1,$2,$3,$4,$5,$6,$7,$8)",
    [a.id, action, entityType, entityId, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), a.requestId, a.ipHash ?? null]);
