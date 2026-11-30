import type { z } from "zod";
import type { provenanceAmendmentSchema, provenanceDraftSchema } from "@latchkey/shared";
import { AppError } from "../errors.js";
import { withTx } from "../db.js";
import { audit, type Actor, type Services } from "../deps.js";

type Draft = z.infer<typeof provenanceDraftSchema>;
const lock = async (c: any, versionId: string) => {
  if (!(await c.query("select 1 from resource_versions where id=$1", [versionId])).rowCount) throw new AppError("RESOURCE_NOT_FOUND", "Version not found.");
  return (await c.query("select * from resource_provenance where version_id=$1 for update", [versionId])).rows[0];
};
/** draft -> reviewed -> approved. The database trigger enforces the transitions; approved rows can never change. */
export async function saveDraft(s: Services, a: Actor, versionId: string, d: Draft) {
  return withTx(s.pool, async (c) => {
    const cur = await lock(c, versionId);
    if (cur && cur.state !== "draft") throw new AppError("RESOURCE_LOCKED", `Provenance is ${cur.state} and cannot be edited${cur.state === "reviewed" ? " (send it back to draft first)" : "; record an amendment instead"}.`);
    const v = [d.origin, d.humanReviewed, d.humanRefined, JSON.stringify(d.thirdPartyAssets), d.thirdPartyLicenseVerified, JSON.stringify(d.checklist)];
    const id = cur
      ? (await c.query("update resource_provenance set origin=$2, human_reviewed=$3, human_refined=$4, third_party_assets=$5, third_party_license_verified=$6, checklist=$7 where version_id=$1 returning id", [versionId, ...v])).rows[0].id
      : (await c.query("insert into resource_provenance(version_id, origin, human_reviewed, human_refined, third_party_assets, third_party_license_verified, checklist, created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning id", [versionId, ...v, a.id])).rows[0].id;
    await audit(c, a, cur ? "provenance.update_draft" : "provenance.create", "resource_provenance", id, cur ? { origin: cur.origin } : undefined, d);
    return id as string;
  });
}
export async function transition(s: Services, a: Actor, versionId: string, to: "reviewed" | "approved" | "draft") {
  return withTx(s.pool, async (c) => {
    const cur = await lock(c, versionId);
    if (!cur) throw new AppError("RESOURCE_NOT_FOUND", "No provenance record for this version yet.");
    const ok = (cur.state === "draft" && to === "reviewed") || (cur.state === "reviewed" && (to === "approved" || to === "draft"));
    if (!ok) throw new AppError("RESOURCE_LOCKED", `Provenance cannot move from ${cur.state} to ${to}.`);
    try {
      if (to === "reviewed") await c.query("update resource_provenance set state='reviewed', reviewed_by=$2, reviewed_at=now() where version_id=$1", [versionId, a.id]);
      else if (to === "approved") await c.query("update resource_provenance set state='approved', approved_by=$2, approved_at=now() where version_id=$1", [versionId, a.id]);
      else await c.query("update resource_provenance set state='draft', reviewed_by=null, reviewed_at=null where version_id=$1", [versionId]);
    } catch (e: any) {
      if (e.constraint === "provenance_approval_requirements") throw new AppError("VALIDATION_FAILED", "Approval needs every human confirmation (reviewed, refined, third-party licenses verified) and all eight checklist items set to true.");
      throw e;
    }
    await audit(c, a, `provenance.${to === "draft" ? "send_back" : to}`, "resource_provenance", cur.id, { state: cur.state }, { state: to });
  });
}
/** The only way to correct approved provenance: an append-only, audited amendment with a reason. */
export async function amend(s: Services, a: Actor, versionId: string, input: z.infer<typeof provenanceAmendmentSchema>) {
  return withTx(s.pool, async (c) => {
    const cur = await lock(c, versionId);
    if (!cur) throw new AppError("RESOURCE_NOT_FOUND", "No provenance record for this version.");
    if (cur.state !== "approved") throw new AppError("CONFLICT", "Only approved provenance is amended; edit drafts directly.");
    const id = (await c.query("insert into resource_provenance_amendments(provenance_id, amended_by, reason, changes) values($1,$2,$3,$4) returning id", [cur.id, a.id, input.reason, JSON.stringify(input.changes)])).rows[0].id as string;
    await audit(c, a, "provenance.amend", "resource_provenance", cur.id, undefined, { amendmentId: id, reason: input.reason, changes: input.changes });
    return id;
  });
}
