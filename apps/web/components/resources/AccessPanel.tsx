"use client";
import { useState } from "react";
import type { AccessState } from "@latchkey/shared";
import { Alert, Button, ButtonLink, Card, Select } from "@/components/ui/ui";
import { call } from "@/lib/client";
import { bytes, money, type Detail, type Integrations, type LicenseDTO } from "@/lib/types";
import { LicenseSummary } from "./ResourceDetails";

const ERRORS: Record<string, string> = { NO_PREMIUM_CREDITS: "You have no premium downloads left in this unlock window.", STORAGE_UNAVAILABLE: "This download is temporarily unavailable. Please try again in a few minutes.", RATE_LIMITED: "Too many requests. Please wait a moment.", UNAUTHENTICATED: "Your session has expired. Sign in again.", FORBIDDEN: "You do not have access to this resource." };

/**
 * Shows what the SERVER says the visitor can do. It never decides access itself. Purchase and rewarded-ad unlock are shown as
 * unavailable because those backend capabilities do not exist yet: there is no checkout and no verified ad reward to call.
 */
export function AccessPanel({ r, access, integrations, next }: { r: Detail; access: AccessState; integrations: Integrations | null; next: string }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null), [versionId, setVersionId] = useState("");
  const canGet = ["admin", "free", "purchased", "premium_unlocked"].includes(access.state);
  async function download() {
    setBusy(true); setMsg(null);
    const res = await call("POST", `/api/resources/${r.slug}/download`, versionId ? { versionId } : {}, { "Idempotency-Key": crypto.randomUUID() });
    setBusy(false);
    if (!res.ok) return setMsg({ tone: "error", text: ERRORS[res.error?.code ?? ""] ?? res.error?.message ?? "The download could not start." });
    const d = res.data.download; setMsg({ tone: "success", text: `Starting download of v${d.version}${d.creditSpent ? ` (${d.creditsLeft} premium download${d.creditsLeft === 1 ? "" : "s"} left)` : ""}.` });
    window.location.assign(d.url);
  }
  const unavailable = (label: string, why: string) => <><Button disabled className="w-full">{label}</Button><p className="mt-2 text-xs text-zinc-500">{why}</p></>;
  const a = access; let heading = "", body: React.ReactNode = null;
  if (a.state === "login_required") { heading = "Sign in to continue"; body = <><p className="text-sm text-zinc-400">An account is needed to download resources.</p><div className="mt-4 flex gap-2"><ButtonLink href={`/login?next=${encodeURIComponent(next)}`} className="flex-1">Sign in</ButtonLink><ButtonLink href="/signup" variant="outline" className="flex-1">Create account</ButtonLink></div></>; }
  else if (a.state === "unavailable") { heading = "Resource unavailable"; body = <p className="text-sm text-zinc-400">This resource is {a.reason === "archived" ? "archived" : "not published"}.</p>; }
  else if (a.state === "purchase_required") { heading = money(a.priceMinor, a.currency); body = unavailable("Purchase", `Checkout is not available yet (payments: ${integrations?.payments ?? "unknown"}). Nothing can be bought until real payments are connected.`); }
  else if (a.state === "premium_locked") { heading = "Premium resource"; body = <>{unavailable("Unlock with a rewarded ad", `Rewarded-ad unlock is not available yet (status: ${integrations?.rewardedAds ?? "unknown"}).`)}{a.priceMinor && <p className="mt-2 text-xs text-zinc-500">It can also be purchased for {money(a.priceMinor, a.currency)} once checkout exists.</p>}</>; }
  else if (a.state === "premium_expired") { heading = "Premium access expired"; body = <p className="text-sm text-zinc-400">Your last unlock ended {new Date(a.expiredAt).toLocaleString()}. {unavailable("Unlock again", "Rewarded-ad unlock is not available yet.")}</p>; }
  else if (a.state === "premium_out_of_credits") { heading = "No premium downloads left"; body = <p className="text-sm text-zinc-400">Your unlock is active until {new Date(a.expiresAt).toLocaleString()}, but all of its downloads are used.</p>; }
  else { heading = a.state === "free" ? "Free download" : a.state === "purchased" ? "Purchased" : a.state === "premium_unlocked" ? "Premium unlocked" : "Administrator access";
    body = <>{a.state === "premium_unlocked" && <p className="mb-3 text-sm text-zinc-400">{a.creditsLeft} premium download{a.creditsLeft === 1 ? "" : "s"} left until {new Date(a.expiresAt).toLocaleString()}. Each download uses one.</p>}
      {r.versions.length > 1 && <div className="mb-3"><label htmlFor="version" className="mb-1.5 block text-sm font-medium">Version</label><Select id="version" value={versionId} onChange={(e) => setVersionId(e.target.value)}><option value="">Latest (v{r.versions[0]!.version})</option>{r.versions.map((v) => <option key={v.id} value={v.id}>v{v.version} ({bytes(v.fileSize)})</option>)}</Select></div>}
      <Button onClick={download} disabled={busy || r.versions.length === 0} className="w-full">{busy ? "Preparing…" : "Download ZIP"}</Button>{r.versions.length === 0 && <p className="mt-2 text-xs text-zinc-500">No published version yet.</p>}</>; }
  const owned: LicenseDTO | null = r.purchasedLicense;
  return (
    <aside aria-label="Access" className="space-y-4 lg:sticky lg:top-6">
      <Card className="p-5"><h2 className="mb-3 text-lg font-medium">{heading}</h2>{body}{msg && <div className="mt-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}</Card>
      {canGet && owned && <LicenseSummary license={owned} heading="Your license (as purchased)" />}
      <LicenseSummary license={r.license} heading={owned ? "Current license for new buyers" : "License"} />
    </aside>
  );
}
