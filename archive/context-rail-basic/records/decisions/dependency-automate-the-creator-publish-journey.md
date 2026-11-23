---
primitive: record
preset: decision
title: Dependency on automate-the-creator-publish-journey
tags: []
id: 01M70DCHSN7VXTS70BE5XEMCSM
kind: decision.made
at: '2026-11-09T15:03:50Z'
actor: human
about:
- run-the-release-smoke-and-e2e-twice
data:
  schema: 1
  decision_class: cto-reversible
  reason: CTO release sequencing 2026-11-09
  before:
    depends_on:
    - fill-production-env-and-rotate-secrets
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
  after:
    depends_on:
    - automate-the-creator-publish-journey
    - fill-production-env-and-rotate-secrets
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: c4a6f33e35199d7743b875760991ec82668a9be30cdc95357f8d2094687c36f4
---
CTO release sequencing 2026-11-09