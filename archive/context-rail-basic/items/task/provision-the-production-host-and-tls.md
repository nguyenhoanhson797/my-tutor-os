---
primitive: item
preset: task
title: Provision the production host and TLS
status: todo
tags:
- task
- phase-2
- launch-blocker
created: '2026-11-09T07:21:38Z'
updated: '2026-11-09T15:03:15Z'
part_of:
- '[[hosted-operations]]'
depends_on:
- '[[clean-the-baseline-and-create-the-beta-tag]]'
---
Phase PHASE-2.

Linux host, DNS, ports 80/443, SSH key-only, firewall, unattended updates, and Caddy ACME certificate. Remove every rehearsal overlay.

Roadmap: docs/18_ROADMAP_TO_REAL_USERS.md (P2.1).
