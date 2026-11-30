# Resource upload workflow (administrator)

The administrator creates, uploads, reviews and publishes every resource. The platform contains no seeded or generated inventory: a fresh database has an empty catalog, and published resources appear in the storefront automatically through the API.

## Lifecycle
```
resource:  draft ──publish──> published ──archive──> archived ──restore──> draft
version:   draft ("validated" once the package passed server validation) ──publish──> published   (one-way, immutable afterwards)
provenance: draft ──review──> reviewed ──approve──> approved (immutable; corrections are audited amendments)
```
"Validated" is shown in the UI for a draft version whose validation report is ok. It is derived, not a separate stored state: a version row only exists after the package passed validation, so there is no way to create an unvalidated version.
Nothing becomes public because an upload succeeded. A new upload is always a draft version.

## The five steps (`/admin/resources/new`, `/admin/resources/[id]/edit`, `/admin/resources/[id]/versions`)
1. **Details.** Title, slug (generated from the title, editable), short and full description, resource type, access type, price (USD), category, tags, license, framework/styling/language, demo/Figma/GitHub links, Lemon Squeezy product and variant ids for priced resources, thumbnail, gallery images, optional live-preview HTML. Saving creates (or updates) the draft. Categories, tags and licenses can be created from the same page; licenses are immutable once created.
   *Structural fields* (type, access type, price, license, framework, styling, language, store ids) can only change while the resource is a draft.
2. **Package.** Choose a version number, the version's license, release notes and a ZIP (up to 50 MB). The UI shows file name and size, upload progress, then "validating", and on failure lists every problem the server found with a "choose a different file" action. Each new upload is a new immutable version; an existing version is never replaced.
3. **Provenance (also where third-party declarations live).** Provenance is per version, so this step comes after the upload. Nothing is pre-filled or assumed: the administrator states the origin, confirms human review and refinement, lists every third-party asset (source, license, license URL, redistribution and modification rights) and ticks the eight publishing confirmations. The server refuses approval until all are true. Buttons: save draft, mark reviewed, approve, send back. Approved records can only be corrected with a recorded amendment.
4. **Review.** Metadata, version, package size and checksum, validation result and warnings, both licenses, provenance state, who uploaded and when, and the live list of publication checks.
5. **Save as draft or publish.** "Done, keep as draft" is the default path. Publish is enabled only when every check passes. If the version's license differs from the advertised license the administrator must tick an explicit confirmation. The server re-checks everything inside the publishing transaction, so the list on screen is advisory and the server's answer is authoritative.

## What the server validates on upload
ZIP signature, 50 MB size, at most 2000 entries, 50 MB per file and 200 MB total uncompressed, compression ratio, path traversal, absolute and backslash paths, encrypted entries, symbolic links, duplicate and control-character names, native executables, and the required files at the package root: `manifest.json`, `README.md`, `LICENSE.md`, `THIRD_PARTY_ASSETS.md` (non-empty). The manifest must match the schema and agree with the declared version and the resource's type. `PROVENANCE.md` is recommended and produces a warning if absent. Archives are read, never extracted.

## Images
PNG, JPEG or WebP up to 2 MB, identified by file content (the file name and declared type are ignored). SVG and GIF are refused. One thumbnail (replaceable) and up to eight gallery images per resource. Images live in private storage and are served through short-lived signed redirects.

## Records kept
Uploader and time (version row and `upload_attempts`), every rejected attempt with reasons, reviewer and approver (provenance), publisher and time (`version_states`), archiver (audit log), and every administrative mutation in the append-only `admin_audit_logs`.

## API used by the wizard
`POST|PATCH /api/admin/resources`, `PUT /api/admin/resources/:id/images/thumbnail`, `POST|DELETE .../images`, `PUT .../preview`, `POST .../versions` (multipart), `PUT|POST /api/admin/versions/:id/provenance...`, `GET .../publish-check`, `POST .../publish`, `POST .../archive|restore`, `GET /api/admin/dashboard`, `GET /api/admin/upload-attempts`.

## Not covered by automated tests
The wizard's React interface (it is type-checked and built, and every API call it makes is tested, but no browser test drives it).
