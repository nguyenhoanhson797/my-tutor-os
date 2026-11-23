---
primitive: record
preset: decision
title: Dependency on automate-the-learner-course-journey
tags: []
id: 01M70DCZPZNS9JG2010F0H0P7T
kind: decision.made
at: '2026-11-09T15:04:05Z'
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
    - fill-production-env-and-rotate-secrets
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
  after:
    depends_on:
    - automate-the-creator-publish-journey
    - automate-the-learner-course-journey
    - fill-production-env-and-rotate-secrets
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: c086b6118c672db204a94ddf99262013b7b6afca3a2a8d2b4d5acbdd6ec9004f
---
CTO release sequencing 2026-11-09