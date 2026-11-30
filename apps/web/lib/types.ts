import type { AccessState } from "@latchkey/shared";
export type { AccessState };
export interface Me { id: string; name: string; email: string; role: "user" | "admin"; emailVerified: boolean }
export interface Card { id: string; slug: string; title: string; shortDescription: string; resourceType: string; accessType: "free" | "paid" | "premium"; priceMinor: number; currency: string; framework: string; styling: string; language: string;
  thumbnailUrl: string | null; featured: boolean; publishedAt: string | null; category: { slug: string; name: string } | null; tags: { slug: string; name: string }[]; latestVersion: string | null }
export interface Page<T> { items: T[]; page: number; limit: number; total: number; hasNext: boolean }
export interface LicenseDTO { type: string; version: string; title: string; terms: { personal: boolean; commercial: boolean; clientProjects: boolean; redistribution: boolean; resale: boolean; whiteLabel: boolean } }
export interface Detail extends Card { status: string; longDescription: string; demoUrl: string | null; figmaUrl: string | null; githubUrl: string | null; dependencies: Record<string, string>; responsive: boolean; darkMode: boolean; accessibilityStatus: string;
  codePreview: string | null; previewUrl: string | null; images: { id: string; kind: "thumbnail" | "gallery"; alt: string; url: string }[]; license: LicenseDTO | null; purchasedLicense: LicenseDTO | null;
  versions: { id: string; version: string; releaseNotes: string; fileSize: number; publishedAt: string }[] }
export interface Integrations { downloads: string; storage: string; payments: string; rewardedAds: string; email: string }
export const money = (minor: number, currency = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
