---
primitive: record
preset: decision
title: Dependency on fix-public-creator-profiles-and-dead-legacy-routes
tags: []
id: 01M70DDEG28KR56EKW1M72BCC6
kind: decision.made
at: '2026-11-09T15:04:20Z'
actor: human
about:
- run-the-first-beta-cohort
data:
  schema: 1
  decision_class: cto-reversible
  reason: CTO release sequencing 2026-11-09
  before:
    depends_on:
    - add-legal-pages-and-signup-consent
    - automate-the-creator-publish-journey
    - automate-the-learner-course-journey
    - build-the-product-settings-page
    - enable-the-real-agent-for-beta
    - fill-production-env-and-rotate-secrets
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
  after:
    depends_on:
    - add-legal-pages-and-signup-consent
    - automate-the-creator-publish-journey
    - automate-the-learner-course-journey
    - build-the-product-settings-page
    - enable-the-real-agent-for-beta
    - fill-production-env-and-rotate-secrets
    - fix-public-creator-profiles-and-dead-legacy-routes
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: e678131794210566f9224484b6b0deda9334bdb3e5f44b6285a861fcabfc6b9f
---
CTO release sequencing 2026-11-09