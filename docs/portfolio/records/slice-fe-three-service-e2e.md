# FE three-service E2E

## Objective

Prove the learner and creator journeys against the three real services, not against the
monolith or a fake.

## Acceptance

- The creator journey runs: sign in, create a course and lesson, generate an optional draft,
  preview, publish a release, share it and see it in a second account.
- The learner journey runs: discover, enroll, complete a lesson, submit an assessment,
  persist progress and resume on a second device.
- The Agent journey runs with the provider available and with it disabled; the
  deterministic learning path does not depend on a model turn.
- The suite runs twice against the same tag set and records the commands, the three service
  commits and the result.
- A cutover rollback command is recorded and exercised; the monolith remains the fallback
  until the release gate passes.
