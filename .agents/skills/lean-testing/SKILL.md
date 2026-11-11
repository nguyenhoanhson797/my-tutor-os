---
name: lean-testing
description: Use the smallest sufficient check; zero new tests is valid; admit permanent
  tests only for a named recurring failure.
---
<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:60955f30831d1b80fde394181c5f8eb5dcad93931b13ad4f74da48bcdefc6c4e -->
# Lean testing

Use the smallest sufficient evidence for the concrete risk. **Zero new tests is valid and often preferable.** Test volume is not proof of progress.

## Select evidence before generating tests

- Identify the changed behavior and a meaningful failure.
- Reuse existing checks unchanged when they are sufficient.
- For behavioral uncertainty, run the real product entry point and inspect the outcome, including relevant persistence. A temporary command, browser interaction or diagnostic probe is evidence; it does not have to become a permanent suite.
- A live pass does not replace targeted protection for money, authorization, concurrency, protocol or other critical faults.

## Admit a permanent test only when justified

Add a test only when an existing check inadequately exposes a meaningful failure and repeated automated detection justifies its execution and maintenance cost. State the failure and the reason in one sentence in the task or change description.

- Prefer existing cases, fixtures and commands.
- Do not mirror the implementation, copy expected-value tables, add broad snapshots or create speculative test families.
- Keep exact contract values: serialization, security allowlists, financial outputs.
- No test-count, coverage or test-to-product line-ratio targets, and no deletion quotas.

## No test-first policy

There is no separate test-first policy in this project. Lean testing is the only test policy. If a permanent test is admitted, protect the named failure; observing it fail first is a useful technique, never a requirement. Required project checks still run; never weaken a safeguard or alter correct product behavior to make a check pass.
<!-- CONTEXT-RAIL-END -->
