---
primitive: record
preset: decision
title: Dependency on provision-the-production-host-and-tls
tags: []
id: 01M70DCCFWJSXT1T1RMA8XVZZ3
kind: decision.made
at: '2026-11-09T15:03:45Z'
actor: human
about:
- run-the-release-smoke-and-e2e-twice
data:
  schema: 1
  decision_class: cto-reversible
  reason: CTO release sequencing 2026-11-09
  before:
    depends_on:
    - prove-the-0012-migration-upgrade-path
  after:
    depends_on:
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: 9bed376dc81d750c1350a13103ec4ad692234e5c6b76aa831eb30dc4699c46ff
---
CTO release sequencing 2026-11-09