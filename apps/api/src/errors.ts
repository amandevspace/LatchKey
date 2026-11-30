import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { ERROR_STATUS, type ApiError, type ErrorCode } from "@latchkey/shared";
import type { Logger } from "./logger.js";

export class AppError extends Error {
  status: number;
  constructor(public code: ErrorCode, message: string, public details?: ApiError["error"]["details"]) { super(message); this.status = ERROR_STATUS[code]; }
}
const FRIENDLY: Record<string, string> = {
  resources_slug_key: "That slug is already in use or reserved by an earlier name.", resource_slug_history_pkey: "That slug is already in use or reserved by an earlier name.",
  resource_versions_resource_id_version_key: "That version already exists for this resource. Release a new version number.",
  resources_variant: "That Lemon Squeezy variant is already attached to another resource.", categories_slug_key: "That category slug already exists.",
  tags_slug_key: "That tag slug already exists.", licenses_license_type_version_key: "That license type and version already exist. Licenses are immutable; publish a new version.",
};
/** Database rule violations become predictable API errors. Only our own trigger messages (SQLSTATE 55000) are shown verbatim. */
export function translateDbError(err: any): AppError {
  if (err.code === "23505") return new AppError("CONFLICT", FRIENDLY[err.constraint] ?? "That already exists.");
  if (err.code === "55000") return new AppError("RESOURCE_LOCKED", String(err.message));
  if (err.code === "23503") return new AppError("VALIDATION_FAILED", "A referenced item does not exist.");
  if (err.code === "23514") return new AppError("VALIDATION_FAILED", "The values break a data rule.", [{ path: String(err.constraint ?? "constraint"), message: "Constraint violated." }]);
  return new AppError("INTERNAL", "Something went wrong. Try again.");
}
export const notFound: RequestHandler = (_req, _res, next) => next(new AppError("NOT_FOUND", "Not found."));
export const asyncHandler = (fn: (...a: Parameters<RequestHandler>) => Promise<unknown>): RequestHandler => (req, res, next) => { fn(req, res, next).catch(next); };

export const errorHandler = (logger: Logger): ErrorRequestHandler => (err, req, res, _next) => {
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err instanceof ZodError) e = new AppError("VALIDATION_FAILED", err.issues[0]?.message ?? "Invalid request.", err.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  else if (err?.type === "entity.parse.failed") e = new AppError("VALIDATION_FAILED", "The request body is not valid JSON.");
  else if (err?.code === "LIMIT_FILE_SIZE") e = new AppError("PAYLOAD_TOO_LARGE", "The file is larger than 50 MB.");
  else if (err?.name === "MulterError") e = new AppError("VALIDATION_FAILED", "The upload is not acceptable (check the fields and attach a single .zip file).");
  else if (typeof err?.code === "string" && /^(23|55)/.test(err.code) && err?.severity === "ERROR") e = translateDbError(err);
  else if (err?.type === "entity.too.large") e = new AppError("PAYLOAD_TOO_LARGE", "The request body is too large.");
  else { logger.error("unhandled error", { requestId: req.id, route: req.path, err }); e = new AppError("INTERNAL", "Something went wrong. Try again."); }
  if (e.status >= 500 && !(err instanceof AppError)) { /* already logged */ }
  const body: ApiError = { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } };
  res.status(e.status).json(body);
};
