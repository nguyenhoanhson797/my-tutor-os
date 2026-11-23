---
primitive: record
preset: decision
title: Dependency on automate-the-learner-course-journey
tags: []
id: 01M70DCKST0PDCJBQEPW80GFEX
kind: decision.made
at: '2026-11-09T15:03:52Z'
actor: human
about:
- run-the-release-smoke-and-e2e-twice
data:
  schema: 1
  decision_class: cto-reversible
  reason: CTO release sequencing 2026-11-09
  before:
    depends_on:
    - automate-the-creator-publish-journey
    - fill-production-env-and-rotate-secrets
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
  after:
    depends_on:
    - automate-the-creator-publish-journey
    - automate-the-learner-course-journey
    - fill-production-env-and-rotate-secrets
    - prove-the-0012-migration-upgrade-path
    - provision-the-production-host-and-tls
digest: cdef1cf6b212e60e5da58163d79e61dc6d6395309f207c132d96e8b8603974fd
---
CTO release sequencing 2026-11-09