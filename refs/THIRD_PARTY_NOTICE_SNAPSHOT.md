# DeepTutor Third-Party Notice Snapshot

**Source:** https://github.com/HKUDS/DeepTutor/blob/v1.7.0/THIRD_PARTY_NOTICES.md  
**Observed:** 2026-10-30

The inspected notice file lists:

| Component | License shown upstream | Notes in upstream file |
|---|---|---|
| CSSwitch | MIT | Describes adapted OAuth/credential lifecycle concepts |
| Hermes Agent | MIT | Describes adapted Feishu/Lark and WeCom registration flow concepts |
| thinking-orbs | MIT | Source is vendored under `web/vendor/thinking-orbs/`; local modifications are described |

This list is not a complete dependency audit. A commercial build must inventory the exact source tree, lockfiles, generated bundle, vendored assets, and all model/API providers used.

## Required action for a fork

- Keep the upstream `THIRD_PARTY_NOTICES.md` unless an accurate updated notice replaces it.
- Preserve applicable MIT copyright and license text for components you distribute.
- Review each dependency and any transitive dependency for redistribution obligations.
- Add notices for any new third-party component you vendor or bundle.
- Do not assume an npm/pip dependency's license covers its fonts, datasets, models, or hosted service.

Always compare this snapshot with the official notice file from the exact commit that you fork.
