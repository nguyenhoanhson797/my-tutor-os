# Commercial Fork License Checklist (Apache-2.0 Starting Point)

This is a practical engineering checklist, not legal advice.

## Apache 2.0 obligations to operationalize

**Important:** `APACHE-2.0.txt` in this blueprint is the standard Apache 2.0 text, not a copy of DeepTutor v1.7.0's complete `LICENSE` file. The tagged upstream file includes additional project-specific copyright/application text. Copy and retain the exact `LICENSE` from the commit you fork; do not substitute this reference file for it.

- [ ] Keep a copy of the Apache 2.0 license with source/distributions where required.
- [ ] Preserve relevant copyright, patent, trademark, and attribution notices from upstream source.
- [ ] Mark files you changed with prominent notices that you modified them.
- [ ] If upstream includes a `NOTICE` file, include its required attributions in the distribution as specified by the license. Verify the exact tagged tree; do not assume README is the only notice location.
- [ ] Do not use upstream project/author marks to imply endorsement.
- [ ] Review patent termination and redistribution terms with counsel if the product is strategically material.
- [ ] Maintain a component-level software bill of materials (SBOM) and license inventory.

## What Apache 2.0 generally permits

The license grants rights to reproduce, prepare derivative works, publicly display/perform, sublicense, and distribute source/object forms subject to its conditions. Commercial sale and closed-source proprietary additions are generally compatible with Apache 2.0. The original licensed portions remain subject to Apache 2.0 and required notices. The Apache Software Foundation's FAQ explains that Apache-licensed improvements may be sold or kept private subject to compliance: https://www.apache.org/foundation/license-faq.

## What it does not automatically grant

- Trademark rights or endorsement.
- Rights to third-party assets whose own license differs.
- Commercial rights to external models, datasets, APIs, course content, fonts, images, audio/video, or user-uploaded material.
- Compliance with privacy, consumer, education, payment, child-protection, or data-localization law.

## Release process

1. Pin exact upstream commit.
2. Generate SBOM and dependency license report.
3. Compare upstream `LICENSE`, `NOTICE` (if present), and `THIRD_PARTY_NOTICES.md`.
4. Review new bundled files and generated assets.
5. Add modification notices to changed upstream files as appropriate.
6. Prepare a product-specific NOTICE/attribution bundle.
7. Obtain legal review before first public commercial distribution.
