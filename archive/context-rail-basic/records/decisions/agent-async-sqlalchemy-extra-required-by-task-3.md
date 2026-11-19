---
primitive: record
preset: decision
title: Agent async SQLAlchemy extra required by Task 3
tags:
- decision
id: 01M7ECJ0JQVM44F2AP2B1QX517
kind: decision
at: '2026-11-15T01:18:43Z'
actor: cto
about:
- agent-foundation-in-mytutoros-agent
data: {}
digest: a108438317257e81dcc64a9a220ceaadb5473a0bcdf92960e2a8836538ffe1ec
---
Ruling RA11: enable the required SQLAlchemy asyncio extra at the already pinned version, `SQLAlchemy[asyncio]==2.1.6`, in Agent Task 3. Commit the resulting lockfile with the resolved greenlet version; do not upgrade unrelated packages.

Evidence: the Task 3 implementer reproduced `ImportError: The SQLAlchemy asyncio module requires that the Python 'greenlet' library is installed` from `import sqlalchemy.ext.asyncio`. The existing Agent suite passed, but the approved async DB architecture cannot import with the original pin. No candidate was created and no source changes were made before escalation.

Choice: use the upstream-supported extra rather than inventing an async implementation or changing SQLAlchemy's version. Scope: Agent pyproject/lockfile and the existing Task 3 async DB implementation. The amended source plan and task brief carry this prerequisite. Existing security, tenancy, migration and protocol safeguards stay.

Review trigger: async import/frozen sync and real Postgres integration must pass on the new candidate; package audit remains a final gate. Cost if wrong: revert the extra and lockfile diff, then reassess the async driver. This decision changes no permissions, runtime budget, protected acceptance Check or data.
