---
primitive: record
preset: decision
title: Dependency on fill-production-env-and-rotate-secrets
tags: []
id: 01M70DCF9SSKKDSXES2NJJ0J1B
kind: decision.made
at: '2026-11-09T15:03:48Z'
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
    - provision-the-production-host-and-tls
  after:
    depends_on:
    - fill-production-env-and-rotate-secrets
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: b5d1e8d1b2bd8f6eac557e0ec291ac11180dda3eb1a85f01e8e64cb35a301ab7
---
CTO release sequencing 2026-11-09