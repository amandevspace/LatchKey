# Resource creation workflow

Every Latchkey resource is original work. AI may assist; a human is always responsible.

```
Original idea
  -> Original design brief
  -> AI-assisted first draft
  -> Human refinement
  -> Accessibility review
  -> Responsive testing
  -> Code review
  -> Originality / provenance review
  -> License review
  -> Package
  -> Publish
```

## Rules
- **AI may assist creation.** An AI-generated draft is a starting point, never a finished product.
- **Human review and refinement are mandatory.** A person reviews the output, substantially refines layout, interaction, code and documentation, and approves the result.
- **Start from an original brief.** Write the specification from abstract requirements, not from someone else's product.
- **Do not intentionally copy third-party commercial resources** or recreate a recognizable marketplace product.
- **Do not scrape competitor marketplaces** and do not build tooling that imports from them.
- **Do not repackage third-party premium assets** (components, templates, icon packs, fonts, images, animations).
- **Third-party assets need documented redistribution rights**: asset, source, license, license URL, redistribution allowed, modification allowed.
- **Unknown licensing means the asset is not included.**
- A resource is described as original only after an administrator has approved its provenance record.

## Review gates (all required before publishing)
1. Accessibility: keyboard use, focus, labels, contrast, reduced motion; result recorded as `untested`, `tested` or `audited`.
2. Responsive testing on narrow and wide viewports.
3. Code review and a working demo.
4. Originality / provenance review, recorded in the `resource_provenance` table and in `PROVENANCE.md`.
5. License review: license type and version chosen; `LICENSE.md` present.
6. Packaging check (below).

## Package contents
```
resource.zip
  manifest.json            name, version, framework, styling, language, dependencies, resource type
  README.md                installation, usage, dependencies
  LICENSE.md               the versioned license shipped with the download
  THIRD_PARTY_ASSETS.md    every third-party asset with source and license, or "None"
  PROVENANCE.md            how it was made: origin (AI-assisted original or human original), what a human reviewed and refined, reviewer, date
  src/ preview/ screenshots/ figma/ docs/   as the resource type requires
```
Status: partly enforced by the platform now. IMPLEMENTED: the package validator requires `manifest.json`, `README.md`, `LICENSE.md` and `THIRD_PARTY_ASSETS.md` at the root (non-empty) and checks the manifest; `PROVENANCE.md` is recommended and only produces a warning, because the approved provenance record in the database is what the platform relies on; publishing requires an approved provenance record (draft, reviewed, approved) with all eight checklist confirmations and all human confirmations; approved records can only be corrected by audited amendments. NOT enforced: accessibility and responsive testing are recorded by hand (`accessibility_status`), and whether `PROVENANCE.md` agrees with the database record is a human check. No originality-detection or malware scanning exists or is planned; the control is human review.
