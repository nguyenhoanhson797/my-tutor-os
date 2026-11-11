---
primitive: record
preset: decision
title: Dependency on complete-the-security-review-and-scanning
tags: []
id: 01M70DDHMRVY80R6H071FE47X2
kind: decision.made
at: '2026-11-09T15:04:23Z'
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
    - fix-public-creator-profiles-and-dead-legacy-routes
    - prove-off-server-backup-and-restore
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
  after:
    depends_on:
    - add-legal-pages-and-signup-consent
    - automate-the-creator-publish-journey
    - automate-the-learner-course-journey
    - build-the-product-settings-page
    - complete-the-security-review-and-scanning
    - enable-the-real-agent-for-beta
    - fill-production-env-and-rotate-secrets
    - fix-public-creator-profiles-and-dead-legacy-routes
    - prove-off-server-backup-and-restore
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: 3f2bd419518cbe01147c8bc1a0a4441e298a16b130d02a0746a5986767ca3bc3
---
CTO release sequencing 2026-11-09