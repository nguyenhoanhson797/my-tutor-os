# Upstream DeepTutor Baseline & Reference Register

**Snapshot date:** 2026-10-30  
**Planning baseline:** `v1.7.0`, release date 2026-10-28.  
**Official repository:** https://github.com/HKUDS/DeepTutor  
**Pinned tag source:** https://github.com/HKUDS/DeepTutor/tree/v1.7.0

> Important: The ZIP does not contain a clone of DeepTutor. Clone the official repository separately and record the full commit SHA you actually use. A tag name alone is not as strong as a recorded immutable commit hash.

## Verified public references

| Area | Reference | What it supports | What it does not prove |
|---|---|---|---|
| Project overview / capabilities | [README at v1.7.0](https://github.com/HKUDS/DeepTutor/blob/v1.7.0/README.md) | Agent-native learning workspace and named capabilities, setup/deployment notes | Complete commercial LMS/marketplace readiness |
| Release notes | [Releases](https://github.com/HKUDS/DeepTutor/releases) | Release history; v1.7.0 dated 2026-10-28 | Feature quality or production suitability without testing |
| Book data model | [deeptutor/book/models.py](https://github.com/HKUDS/DeepTutor/blob/v1.7.0/deeptutor/book/models.py) | Book/Page/Block/Progress models and block taxonomy | Full authoring UX or stable public block API |
| Third-party notices | [THIRD_PARTY_NOTICES.md](https://github.com/HKUDS/DeepTutor/blob/v1.7.0/THIRD_PARTY_NOTICES.md) | Specific upstream third-party notice inventory | Complete dependency inventory for your built distribution |
| License | [LICENSE](https://github.com/HKUDS/DeepTutor/blob/v1.7.0/LICENSE) | Apache License 2.0 text for that tag | Rights to third-party assets/services beyond their licenses |
| Official documentation | https://deeptutor.info/ | User/developer docs, install and feature details | Your fork's future behavior |
| Apache FAQ | https://www.apache.org/foundation/license-faq | ASF explanation that Apache-licensed improvements may be sold/kept private subject to license terms | Legal advice for your specific business/distribution |
| Apache 2.0 text | https://www.apache.org/licenses/LICENSE-2.0 | Canonical license terms | Trademark license or third-party rights |

## Source snapshot observations

- Current README at the planning date identifies v1.7.0 as released 2026-10-28.
- README includes Course Study and Mastery Path as capabilities; it also records Courses with Little Tutor and Ask Questions among v1.6.0 changes.
- The v1.7.0 Book model uses typed block units and a structured book generation/progress lifecycle.
- Third-party notices list CSSwitch, Hermes Agent, and thinking-orbs with MIT notices at the inspected tag.

All findings should be reconfirmed against the exact source commit before commercial distribution. Upstream may change after this snapshot.

## Reference files included in this package

- `refs/APACHE-2.0.txt` — standard Apache 2.0 license text for convenient reference; **not** a replacement for the exact tagged DeepTutor `LICENSE` file, which contains project-specific notices.
- `refs/UPSTREAM_THIRD_PARTY_NOTICES_v1.7.0.md` — readable snapshot of the three component notices visible in the tagged upstream notice file.
- `refs/DEEPTUTOR_BOOK_MODEL_EXCERPT.md` — concise excerpt/summary of the inspected tagged model (not a replacement for source).
- `refs/THIRD_PARTY_NOTICE_SNAPSHOT.md` — summary of the tagged third-party notice inventory and instruction to preserve the official file.
- `refs/COMMERCIAL_FORK_LICENSE_CHECKLIST.md` — practical compliance checklist.
