---
primitive: record
preset: decision
title: Dependency on prove-smtp-and-turnstile-in-staging
tags: []
id: 01M70DCWK3B09S803N591SQB47
kind: decision.made
at: '2026-11-09T15:04:01Z'
actor: human
about:
- run-the-first-beta-cohort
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
    - fill-production-env-and-rotate-secrets
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: aa1fba20eec1798ed48a9bb83c90a8e07474f8aea274c395328b8d35c7266b92
---
CTO release sequencing 2026-11-09