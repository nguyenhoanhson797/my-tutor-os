---
primitive: record
preset: decision
title: Dependency on enable-the-real-agent-for-beta
tags: []
id: 01M70DD2BWFSHTP0R8EDVR7H4Q
kind: decision.made
at: '2026-11-09T15:04:07Z'
actor: human
about:
- run-the-first-beta-cohort
data:
  schema: 1
  decision_class: cto-reversible
  reason: CTO release sequencing 2026-11-09
  before:
    depends_on:
    - automate-the-creator-publish-journey
    - automate-the-learner-course-journey
    - fill-production-env-and-rotate-secrets
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
  after:
    depends_on:
    - automate-the-creator-publish-journey
    - automate-the-learner-course-journey
    - enable-the-real-agent-for-beta
    - fill-production-env-and-rotate-secrets
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: 20e0e2aaa62e509384cf8bfedabf17a30affe3f6e228aaa24f0ddc93ccde541d
---
CTO release sequencing 2026-11-09