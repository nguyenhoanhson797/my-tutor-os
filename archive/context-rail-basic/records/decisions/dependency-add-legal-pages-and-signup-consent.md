---
primitive: record
preset: decision
title: Dependency on add-legal-pages-and-signup-consent
tags: []
id: 01M70DDBDGHQA1WF97VS4GMP3G
kind: decision.made
at: '2026-11-09T15:04:17Z'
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
    - prove-smtp-and-turnstile-in-staging
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: 15329a7c18912e19c6b7b887656b52824a8fac0dd55c391e975465f53c46b679
---
CTO release sequencing 2026-11-09