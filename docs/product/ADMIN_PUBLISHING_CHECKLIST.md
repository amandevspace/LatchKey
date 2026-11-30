# Administrator publishing checklist

Use this before pressing Publish. Items 1 to 10 are human responsibilities the platform cannot judge for you. Items marked (server) are also enforced by the server, which will refuse to publish if they are not met.

## You decide (not machine-checkable)
1. I created this resource myself or have the right to sell it. I did not copy a third-party commercial template, scrape a marketplace, or repackage someone else's premium assets.
2. If AI helped, I reviewed every part of its output and substantially refined and tested it.
3. Every third-party font, icon, image, library or snippet is listed in `THIRD_PARTY_ASSETS.md` and in the provenance form with its source, license and license URL. If a license is unclear, the asset is removed.
4. The license I attached says what I intend. (Licenses cannot be edited. A different license is a new license version.)
5. Accessibility: keyboard use, focus states, labels, contrast, reduced motion. Responsive on narrow and wide screens. I recorded the result in the accessibility field.
6. The demo, screenshots and README match what is in the ZIP.
7. The price and access type are what I intend. Free, paid and premium behave differently for customers.
8. For priced resources: the Lemon Squeezy product and variant ids are correct. (Real checkout is **not available yet**; a priced resource can be published but cannot be bought until payments are connected.)
9. For premium resources: I understand rewarded-ad unlock is **not available yet**, so premium resources can currently only be obtained by purchase (also not available yet) or by an administrator.
10. I read the version number: published versions can never be changed. Fixes are new versions.

## The server checks (server)
- Metadata: title, short description (10+ characters), full description (20+ characters).
- Resource type and access type are valid; paid resources have a price above zero.
- Pricing: priced resources have both Lemon Squeezy ids.
- A category and at least one tag are assigned.
- The chosen version belongs to this resource.
- The version has a license, and it **matches the resource's advertised license** (or you confirm the change).
- The package file exists in storage.
- The manifest is valid and matches the version and the resource type.
- README.md, LICENSE.md and THIRD_PARTY_ASSETS.md are present in the package.
- The package passed validation.
- Provenance is **approved** (draft, then reviewed, then approved, with every confirmation ticked).
- Inside the publishing transaction: the resource is not archived, nothing was edited out from under the checks, and the version is not already published.

## After publishing
- Open the public page: title, description, images, license summary, version list.
- Check the live preview inside its frame.
- Download it yourself as a normal customer account to confirm the package arrives intact.
- To withdraw a resource: archive it. Existing buyers keep access. (A single published version cannot be withdrawn; release a fixed version.)
