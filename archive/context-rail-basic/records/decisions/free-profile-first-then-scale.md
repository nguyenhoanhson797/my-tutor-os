---
primitive: record
preset: decision
title: Free profile first, then scale
tags:
- decision
- cto
- infrastructure
id: 01M70D7HEDM6SD17CMK94YAM01
kind: decision
at: '2026-11-09T15:01:06Z'
actor: human
about:
- ship-the-lumalearn-course-native-learning-mvp
data: {}
digest: 1c093b817f87bde0f65b5ed488293f8dee86abe3bdcf0dcd5f7b049fd1405437
---
Choice: deploy the free profile first (one free VM or free managed services), then move to the scale profile only after beta evidence.

Rationale: the same image and adapter contracts already run local, free and scale. PLATFORM_PROFILE validates the seams at startup and the managed Compose file points the same app at external PostgreSQL/Redis/S3. Oracle Always Free ARM or a GCP free-trial VM are the realistic first hosts; Firebase is not a full-app backend because Firestore, Cloud Functions and Firebase Auth would rewrite the relational model, durable worker and session flow.

Consequences: PLATFORM_PROFILE=free requires real PostgreSQL, Redis, S3-compatible storage, SMTP and Google OAuth. PLATFORM_PROFILE=scale requires external hosts, HTTPS, scanner and the real agent. No rewrite between the two.
