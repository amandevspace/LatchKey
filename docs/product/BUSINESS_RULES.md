# Business rules

Product behavior, independent of implementation. Rule text is the owner's; the right-hand columns say how each rule is enforced today. Values marked *default* are provisional decisions (D1 to D6 in `docs/PHASE0_REPORT.md`) that the owner can change.

| ID | Rule | Enforced by | Status |
|---|---|---|---|
| BR-001 | Free resources can be downloaded without payment. *(Clarification from the master specification, not a new rule: downloads require a registered account so access can be authorized and recorded; guests can browse and preview.)* | Access state `free` for signed-in users (`login_required` for guests); download endpoint is Phase 3 | access state IMPLEMENTED and tested; download PLANNED |
| BR-002 | Paid resources require a valid purchase entitlement. | Access state `purchase_required` / `purchased` from purchase entitlements; entitlement shape constraints | access state and constraints IMPLEMENTED and tested; creation by payments and download PLANNED (Phases 3 and 4) |
| BR-003 | Premium resources can be accessed through a verified ad reward. | Ad provider adapter + atomic claim | PLANNED (atomic claim SQL IMPLEMENTED) |
| BR-004 | One ad reward grants 24-hour premium access. | `ad_unlock` entitlement, `expires_at = now + 24h` (shape enforced by a check constraint) | PLANNED (constraint IMPLEMENTED) |
| BR-005 | One ad reward grants 3 premium download credits. *(Configurable server-side; 3 is the default.)* | `entitlements.download_credits` | PLANNED (constraint IMPLEMENTED) |
| BR-006 | Each premium download consumes one credit. *(Default D2: every authorization spends a credit, including re-downloads.)* | Atomic `UPDATE ... WHERE download_credits > 0` | PLANNED (SQL proven under 20-way concurrency) |
| BR-007 | Purchase entitlements do not expire unless the refund policy revokes them. | Purchase shape constraint requires `expires_at IS NULL` | PLANNED (constraint IMPLEMENTED) |
| BR-008 | Full refunds revoke the associated purchase entitlement. | Webhook sets `status='revoked'` when the order status is `refunded` | PLANNED (Phase 4) |
| BR-009 | Partial refunds follow the defined partial-refund policy. *(Default D3: access is kept, the order is marked `partial_refund`, `refunded_minor` is recorded and the order is flagged for admin review. An administrator can revoke manually.)* | Webhook status handling | PLANNED (Phase 4) |
| BR-010 | Archived resources remain accessible to users who already have valid entitlements. | Access state ranks purchases above resource status; archiving never touches entitlements | **IMPLEMENTED and tested** (API and pure-function tests) |
| BR-011 | Resource versions are immutable. | Database trigger refuses UPDATE, DELETE and TRUNCATE on `resource_versions`; publication state is a separate one-way row | **IMPLEMENTED and tested** |
| BR-012 | Future resource versions follow the applicable license/update policy. *(Default D4: owners receive every version.)* | Entitlement is per resource and carries the license snapshot of what was bought; the detail endpoint lists every published version | version listing and license snapshot IMPLEMENTED and tested; downloads PLANNED (Phase 3) |

Open owner decisions that change these rules: D1 (premium resources that also have a price), D2 (credit rule), D3 (partial refund), D4 (update rights), D5 (ad network).
