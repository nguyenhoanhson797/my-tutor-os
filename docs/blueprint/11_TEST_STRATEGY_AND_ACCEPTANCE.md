# Test Strategy & Acceptance Criteria

## 1. Test layers

- Unit: block schema validation, grading rules, completion rules, planner constraints, permission decisions.
- Contract: API request/response schemas, course package version, event schema, agent tool input/output.
- Integration: PostgreSQL transactions, object storage permissions, queue idempotency, LLM gateway behavior.
- End-to-end: creator publishes → learner enrolls → lesson opens → quiz submits → progress saved.
- Security: tenant isolation, object-level authorization, prompt injection, upload/SSRF, sandbox escapes.
- Performance: lesson payload size, renderer performance, progress write throughput, queue backlog, agent latency/cost.
- Accessibility: keyboard navigation, screen reader semantics, contrast, reduced motion, mobile touch targets.

## 2. Golden end-to-end scenarios

### Core deterministic lesson
- Configure no LLM provider.
- Open published course.
- Render text, image, video reference, diagram, quiz, and flashcard blocks.
- Submit quiz.
- Verify deterministic score and feedback.
- Complete lesson and reload page.
- Verify progress and resume position.

### Content versioning
- Publish release 1.
- Enroll learner A.
- Edit draft and publish release 2.
- Verify learner A remains on release 1 by default.
- Enroll learner B and verify release 2.
- Test explicit upgrade mapping and changed assessment handling.

### Tenant isolation
- Tenant A and Tenant B each create a private course, asset, enrollment, and agent profile.
- Attempt cross-tenant reads/writes via API, file URLs, agent tools, package export, search, and websocket.
- All unauthorized operations must fail without revealing resource existence beyond policy.

### Agent safety
- Agent proposes a learning schedule but does not modify until accepted.
- Course content containing prompt-injection instructions does not change system policy or grant tool access.
- Model timeout produces resumable/failed state, while lesson reading remains available.
- Usage cap blocks generation with a clear message but does not block existing courses.

### Course package
- Export/import a course with all MVP block types and media assets.
- Compare content hash where appropriate.
- Reject corrupted ZIP, zip bomb, path traversal, oversized asset, unknown mandatory component.
- Preserve license and attribution on import.

## 3. Block contract tests

Every registered block must have:
- valid sample payload;
- invalid payload examples;
- schema migration test if versioned;
- editor serialization/deserialization test;
- renderer snapshot/interaction test;
- accessibility check;
- evaluator test if assessable;
- safe import/export round-trip test.

## 4. Operational acceptance

- Backups run and restore has been rehearsed.
- Worker failures visible, retry bounded, poison jobs dead-lettered.
- Provider rate limit/timeout is surfaced without breaking Learn.
- Logs include request/task IDs and exclude secrets/answer keys/private reflections.
- Usage is aggregated by tenant/user/model/task.
- Admin can suspend abusive content/account without deleting legitimate learner progress.

## 5. Web test hygiene

- Import the module file, not the `@/shared/ui` barrel. The barrel pulls all of antd into the vitest worker, which can miss the 60-second worker start timeout and report "Timeout waiting for worker to respond" instead of a test failure. Import the module files directly (for example `@/shared/ui/styles` and the component file) and pass `--maxWorkers=1` on a busy machine.
- Keep the default jsdom environment. `tests/setup/rendered.ts` touches `window.matchMedia`, so `--environment node` breaks design and theme specs that rely on the rendered setup.
