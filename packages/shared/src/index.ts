import { z } from "zod";

export const ACCESS_TYPES = ["free", "paid", "premium"] as const;
export type AccessType = (typeof ACCESS_TYPES)[number];

/** Error code to HTTP status. The API and the web app share this table. */
export const ERROR_STATUS = {
  VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, SIGNATURE_INVALID: 401, FORBIDDEN: 403, NO_PREMIUM_CREDITS: 403,
  NOT_FOUND: 404, RESOURCE_NOT_FOUND: 404, CONFLICT: 409, AD_SESSION_EXPIRED: 410, PAYLOAD_TOO_LARGE: 413,
  RESOURCE_LOCKED: 409, PUBLISH_BLOCKED: 422, INVALID_PACKAGE: 422,
  AD_NOT_READY: 425, RATE_LIMITED: 429, INTERNAL: 500, STORAGE_UNAVAILABLE: 503,
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;
export interface ApiError { error: { code: ErrorCode; message: string; details?: { path: string; message: string }[] } }

export interface PublicUser { id: string; name: string; email: string; role: "user" | "admin"; emailVerified: boolean; marketingOptIn: boolean }

const email = z.string().trim().toLowerCase().email("Enter a valid email, like you@company.com.").max(254);
const password = z.string().min(8, "Use at least 8 characters.").max(200, "Use at most 200 characters.");
const token = z.string().min(20).max(200);
export const signupSchema = z.object({ name: z.string().trim().min(1, "Enter your name.").max(80), email, password, marketingOptIn: z.boolean().optional().default(false) });
export const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ token, password });
export const verifyEmailSchema = z.object({ token });

// ===== Phase 2: resource domain =====
export const RESOURCE_TYPES = ["component", "section", "page", "effect", "animation", "template", "kit"] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];
export const RESOURCE_STATUSES = ["draft", "published", "archived"] as const;
export type ResourceStatus = (typeof RESOURCE_STATUSES)[number];
export const ACCESSIBILITY_STATUSES = ["untested", "tested", "audited"] as const;
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
export const PROVENANCE_CHECKLIST_KEYS = ["rights", "ai_output_reviewed", "substantially_refined_and_tested", "no_third_party_template_copied",
  "third_party_assets_documented", "redistribution_rights_compatible", "license_present", "third_party_assets_file_present"] as const;
/** Files every resource package must contain at its root. PROVENANCE.md is recommended, not required. */
export const REQUIRED_PACKAGE_FILES = { manifest: "manifest.json", readme: "README.md", license: "LICENSE.md", thirdPartyAssets: "THIRD_PARTY_ASSETS.md" } as const;

export const uuidSchema = z.string().uuid();
export const slugSchema = z.string().min(2).max(80).regex(SLUG_RE, "Use lowercase letters, numbers and single hyphens.");
const uuid = z.string().uuid();
const httpsUrl = z.string().url().max(500).refine((u) => u.startsWith("https://"), "Must start with https://");
const label = z.string().trim().toLowerCase().min(1).max(30).regex(/^[a-z0-9][a-z0-9.+-]*$/, "Use lowercase letters, numbers, dots and hyphens.");
const numericId = z.string().regex(/^\d{1,20}$/, "Must be a number.");
const resourceFields = {
  title: z.string().trim().min(2).max(120), slug: slugSchema,
  shortDescription: z.string().trim().max(300), longDescription: z.string().trim().max(20000),
  resourceType: z.enum(RESOURCE_TYPES), accessType: z.enum(ACCESS_TYPES),
  priceMinor: z.number().int().min(0).max(100_000), currency: z.literal("USD"),
  framework: label, styling: label, language: label,
  categoryId: uuid.nullable(), tagIds: z.array(uuid).max(12), licenseId: uuid.nullable(),
  dependencies: z.record(z.string().max(60), z.string().max(60)),
  demoUrl: httpsUrl.nullable(), figmaUrl: httpsUrl.nullable(), githubUrl: httpsUrl.nullable(), thumbnailUrl: httpsUrl.nullable(),
  responsive: z.boolean(), darkMode: z.boolean(), accessibilityStatus: z.enum(ACCESSIBILITY_STATUSES), featured: z.boolean(),
  lemonProductId: numericId.nullable(), lemonVariantId: numericId.nullable(), codePreview: z.string().max(100_000).nullable(),
};
export const createResourceSchema = z.object(resourceFields).partial().required({ title: true, resourceType: true, accessType: true }).strict();
export const updateResourceSchema = z.object(resourceFields).omit({ slug: true }).partial().strict();
/** Fields that define what a customer buys or downloads. They can only change while the resource is a draft. */
export const STRUCTURAL_FIELDS = ["resourceType", "accessType", "priceMinor", "currency", "framework", "styling", "language", "licenseId", "lemonProductId", "lemonVariantId"] as const;
export const renameSlugSchema = z.object({ slug: slugSchema }).strict();
export const categorySchema = z.object({ slug: slugSchema, name: z.string().trim().min(2).max(60), description: z.string().trim().max(500).default("") }).strict();
export const categoryUpdateSchema = z.object({ name: z.string().trim().min(2).max(60), description: z.string().trim().max(500) }).partial().strict();
export const tagSchema = z.object({ slug: slugSchema, name: z.string().trim().min(2).max(40) }).strict();
export const licenseSchema = z.object({
  licenseType: label, version: z.string().trim().min(1).max(20), title: z.string().trim().min(2).max(120), bodyMarkdown: z.string().trim().min(20).max(50_000),
  allowsPersonal: z.boolean().default(true), allowsCommercial: z.boolean().default(true), allowsClientProjects: z.boolean().default(false),
  allowsRedistribution: z.boolean().default(false), allowsResale: z.boolean().default(false), allowsWhiteLabel: z.boolean().default(false),
}).strict();
export const previewSchema = z.object({ html: z.string().min(1).max(200_000) }).strict();
export const versionMetaSchema = z.object({ version: z.string().regex(SEMVER_RE, "Use a version like 1.0.0."), licenseId: uuid, releaseNotes: z.string().trim().max(5000).default("") });
export const manifestSchema = z.object({
  name: z.string().trim().min(1).max(120), version: z.string().regex(SEMVER_RE), resourceType: z.enum(RESOURCE_TYPES),
  framework: label, styling: label, language: label, dependencies: z.record(z.string(), z.string()).default({}),
});
export const provenanceDraftSchema = z.object({
  origin: z.enum(["ai_assisted_original", "human_original"]), humanReviewed: z.boolean(), humanRefined: z.boolean(),
  thirdPartyAssets: z.array(z.object({ asset: z.string().min(1).max(200), source: z.string().min(1).max(300), license: z.string().min(1).max(100),
    licenseUrl: httpsUrl, redistributionAllowed: z.boolean(), modificationAllowed: z.boolean() })).max(200),
  thirdPartyLicenseVerified: z.boolean(), checklist: z.record(z.enum(PROVENANCE_CHECKLIST_KEYS), z.boolean()),
}).strict();
export const provenanceAmendmentSchema = z.object({ reason: z.string().trim().min(10).max(1000), changes: z.record(z.string(), z.unknown()).refine((c) => Object.keys(c).length > 0, "Describe what changed.") }).strict();
export const publishSchema = z.object({ versionId: uuid, acceptLicenseChange: z.boolean().optional() }).strict();
export const catalogQuerySchema = z.object({
  q: z.string().trim().max(80).optional(), category: slugSchema.optional(), tag: slugSchema.optional(), type: z.enum(RESOURCE_TYPES).optional(),
  access: z.enum(ACCESS_TYPES).optional(), framework: label.optional(), featured: z.enum(["true"]).optional(), sort: z.enum(["new", "title"]).default("new"),
  page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(48).default(24),
});

/** What a user may do with a resource, computed by the server from entitlements. The client only displays it. */
export type AccessState =
  | { state: "admin" }
  | { state: "unavailable"; reason: "draft" | "archived" }
  | { state: "login_required" }
  | { state: "free" }
  | { state: "purchase_required"; priceMinor: number; currency: string }
  | { state: "purchased"; licenseSnapshotId: string }
  | { state: "premium_locked"; priceMinor: number | null; currency: string }
  | { state: "premium_unlocked"; creditsLeft: number; expiresAt: string }
  | { state: "premium_expired"; expiredAt: string }
  | { state: "premium_out_of_credits"; expiresAt: string };
export const canDownload = (a: AccessState) => a.state === "admin" || a.state === "free" || a.state === "purchased" || a.state === "premium_unlocked";
export interface PublishCheckItem { key: string; ok: boolean; message: string }
