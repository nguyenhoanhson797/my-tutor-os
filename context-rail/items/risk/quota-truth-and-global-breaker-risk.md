---
primitive: item
preset: risk
title: Quota truth and global breaker risk
status: proposed
tags:
- risk
created: '2026-11-17T05:15:31Z'
updated: '2026-11-17T05:15:31Z'
part_of:
- '[[agent-runtime-2]]'
---
# Quota truth and global breaker risk

## Trigger

A user or workspace can start more Agent work than the admin limits allow, or a lost Redis
counter lets spend exceed the provider budget.

## Impact

Unbounded model spend, one user starving others, and a limits admin view that reports a
number the runtime does not enforce.

## Mitigation

- Postgres usage is the truth; Redis reservations are rebuilt from it after a loss.
- Reserve an estimate atomically before a run or job and settle the real cost after.
- A global spend breaker stops new runs when the provider budget is reached.
- The limits admin view and the internal effective-limits route read the same source.
- Prove it under contention with a live multi-replica test before Gate A.

## Owner and Review

Owner: Agent lead, with the BE limits owner. Review at P5 exit and before the first real
users. This risk stays open until the contention and live interoperability evidence exists.
