import type { Config } from "../config.js";
import { LocalDiskStorage, type StorageProvider } from "./index.js";
import { R2Storage } from "./r2.js";

export function createStorage(cfg: Config): StorageProvider {
  if (cfg.storageProvider === "r2") return new R2Storage(cfg.r2!);
  if (cfg.isProd) throw new Error("Local storage is not allowed in production.");
  return new LocalDiskStorage(cfg.storageLocalDir, cfg.sessionSecret);
}
