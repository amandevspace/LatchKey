import crypto from "node:crypto";
export const newToken = () => crypto.randomBytes(32).toString("base64url");
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const hmac = (secret: string, v: string) => crypto.createHmac("sha256", secret).update(v).digest("hex");
