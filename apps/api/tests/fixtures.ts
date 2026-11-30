import type pg from "pg";
export const CHECKLIST = Object.fromEntries(["rights", "ai_output_reviewed", "substantially_refined_and_tested", "no_third_party_template_copied", "third_party_assets_documented", "redistribution_rights_compatible", "license_present", "third_party_assets_file_present"].map((k) => [k, true]));
/** Raw-SQL fixtures for tests that exercise database rules directly (they bypass the API on purpose). */
export function fixtures(pool: pg.Pool) {
  let n = 0;
  const q = (s: string, p: unknown[] = []) => pool.query(s, p), one = async (s: string, p: unknown[] = []) => (await q(s, p)).rows[0].id as string;
  const f = {
    user: (role = "user") => one("insert into users(name,email,password_hash,role) values('u',$1,'h',$2) returning id", [`f${++n}@x.com`, role]),
    license: () => one("insert into licenses(license_type,version,title,body_markdown) values('commercial',$1,'Commercial','Terms for the commercial license') returning id", [`v${++n}`]),
    category: () => one("insert into categories(slug,name) values($1,'Cat') returning id", [`cat-${++n}`]),
    resource: (o: { access?: string; price?: number; slug?: string } = {}) => one("insert into resources(slug,title,resource_type,access_type,price_minor,framework,styling) values($1,'t','component',$2,$3,'r','t') returning id", [o.slug ?? `fx-${++n}`, o.access ?? "free", o.price ?? (o.access === "paid" ? 900 : 0)]),
    version: async (resourceId: string, admin: string, license?: string) => { const v = await one("insert into resource_versions(resource_id,version,package_storage_key,file_size,checksum_sha256,created_by,license_id) values($1,$2,$3,1,'c',$4,$5) returning id", [resourceId, `1.${++n}.0`, `k/${n}`, admin, license ?? (await f.license())]); await q("insert into version_states(version_id) values($1)", [v]); return v; },
    approvedProvenance: async (versionId: string, admin: string) => { const p = await one("insert into resource_provenance(version_id,origin,human_reviewed,human_refined,third_party_license_verified,checklist,created_by) values($1,'ai_assisted_original',true,true,true,$2,$3) returning id", [versionId, JSON.stringify(CHECKLIST), admin]);
      await q("update resource_provenance set state='reviewed', reviewed_by=$2, reviewed_at=now() where id=$1", [p, admin]); await q("update resource_provenance set state='approved', approved_by=$2, approved_at=now() where id=$1", [p, admin]); return p; },
    publishVersion: async (versionId: string, admin: string) => { await f.approvedProvenance(versionId, admin); await q("update version_states set state='published', published_at=now(), published_by=$2 where version_id=$1", [versionId, admin]); },
  };
  return f;
}
