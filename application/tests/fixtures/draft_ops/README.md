# Draft ops fixtures

This directory is the Task 0.3 contract for the Task 2.1 TypeScript port.

Each `*.json` file except `errors.json` is one success case:

- `input`: the course content passed to `apply_ops`
- `ops`: the ordered draft operations
- `expected`: the exact value returned by `apply_ops(input, ops)`

The port must apply `ops` to `input` and compare the result to `expected` with exact
structural equality against the parsed JSON. No normalization is permitted. Do not fill
schema defaults, drop `null`s, renumber positions, or sort modules and lessons before
comparing. `expected` is literal backend output and already contains every default the
backend serializes.

`errors.json` holds the failure cases. Each case has `input`, `ops`, and
`error: {index, reason}`. The port must fail with its equivalent of `OpError(index, reason)`
using the same pair.

Semantics pinned by specific fixtures:

- `append_at_len.json`: `index == len(siblings)` appends.
- `update_block_rename.json`: `update_block` may replace the block id; a rename is allowed
  when the new id is unique.
- `multi_op.json`: module, lesson, and block ops in one batch; the HTTP test asserts the
  content and that the revision advances by exactly one.
- `errors.json` also pins `invalid_block` only for a bad block in the op's own `block` field or
  in nested `blocks` content of an added module or lesson. A `block`/`blocks` key in a patch or
  at op level is `invalid_payload`.
- `errors.json` also pins negative indexes as `invalid_index` once id checks pass. Id checks run
  first, so an unknown id with a negative index is `not_found` and a duplicate id with a negative
  index is `duplicate_id`. Move indexes are evaluated after removal, and `position` in an update
  patch is `invalid_payload`.

## Port strictness notes (Task 2.1)

The TypeScript port is deliberately strict in two places where Pydantic is lax:

- **UUID format.** UUID fields must be canonical hyphenated strings. Braced (`{...}`) and
  compact 32-hex forms are rejected by the port; Python accepts and normalises them.
- **Index type.** `index` must be a JSON integer. Numeric strings such as `"1"` are rejected by
  the port; Pydantic coerces them.

These differences do not affect any fixture in this directory. Markdown safety checks decode the
full HTML5 named-entity set with the `entities` package, matching Python's `html.unescape`
(including `&colon;`).
