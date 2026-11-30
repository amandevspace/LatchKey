import fs from "node:fs";
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { safeFilename, safeKey, type PresignOptions, type StorageProvider } from "./index.js";

export interface R2Options { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string }
/**
 * Cloudflare R2 (any S3-compatible store). The bucket must be PRIVATE; this class never builds public URLs.
 * IMPLEMENTATION STATUS: implemented and verified locally against an S3-compatible test double that checks SigV4 signatures.
 * NOT yet verified against a real Cloudflare R2 bucket.
 */
export class R2Storage implements StorageProvider {
  readonly kind = "r2" as const;
  private s3: S3Client;
  constructor(private o: R2Options) {
    this.s3 = new S3Client({ region: "auto", endpoint: o.endpoint, forcePathStyle: true, credentials: { accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey }, maxAttempts: 3,
      // Recent SDK versions add CRC32 trailer checksums by default; R2 and other S3-compatible stores need them only when required.
      requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  }
  async put(key: string, sourceFile: string, opts?: { contentType?: string }) {
    const size = (await fs.promises.stat(sourceFile)).size; // streamed from disk; never buffered in memory
    await this.s3.send(new PutObjectCommand({ Bucket: this.o.bucket, Key: safeKey(key), Body: fs.createReadStream(sourceFile), ContentLength: size, ContentType: opts?.contentType ?? "application/octet-stream" }));
  }
  async exists(key: string) {
    try { await this.s3.send(new HeadObjectCommand({ Bucket: this.o.bucket, Key: safeKey(key) })); return true; }
    catch (e: any) { if (e?.$metadata?.httpStatusCode === 404 || e?.name === "NotFound" || e?.name === "NoSuchKey") return false; throw e; }
  }
  async remove(key: string) { await this.s3.send(new DeleteObjectCommand({ Bucket: this.o.bucket, Key: safeKey(key) })); }
  async ready() { await this.s3.send(new HeadBucketCommand({ Bucket: this.o.bucket })); }
  async presignGet(key: string, o: PresignOptions) {
    const url = await getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.o.bucket, Key: safeKey(key),
      ResponseContentDisposition: `${o.inline ? "inline" : "attachment"}${o.filename ? `; filename="${safeFilename(o.filename)}"` : ""}`, ...(o.contentType ? { ResponseContentType: o.contentType } : {}) }), { expiresIn: o.expiresSeconds });
    return { url, expiresAt: new Date(Date.now() + o.expiresSeconds * 1000) };
  }
}
