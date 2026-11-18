# {title}

## Endpoint

```text
METHOD /api/v1/...
```

## Purpose

What one operation does and what it must never do.

## Auth and tenancy

- Authentication:
- Tenant scope:
- Roles or permissions:
- CSRF:
- Rate limit:

## Request

Path parameters:

Query parameters:

Headers:

Body schema:

Validation rules:

## Response

Success status and body:

```json
{}
```

## Errors

| Status | Code | When | Client action |
|---|---|---|---|
| 400 | validation_error | ... | ... |
| 403 | forbidden | ... | ... |
| 404 | not_found | ... | ... |
| 409 | conflict | ... | ... |

## Idempotency and concurrency

- Idempotency key:
- Conflict or version check:
- Retry behavior:

## Pagination and limits

- Cursor or offset:
- Page size:
- Maximum body size:
- Timeout:

## Privacy

- Fields excluded from logs:
- Fields excluded from responses:
- Retention and deletion:

## Examples

Request:

Response:
