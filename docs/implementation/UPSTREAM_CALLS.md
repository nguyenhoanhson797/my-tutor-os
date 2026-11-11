# Upstream call audit (web, cloud MVP)

Date: 2026-10-31. Owner: web workstream (plan Task W1).

## Scope

"Product" means the code the cloud MVP serves:

- `app/layout.tsx` (root layout, loaded by every page)
- every page under `app/(platform)/`
- `features/platform/**` (the product client, shell, learner, creator, sharing, planner, identity)
- `shared/api/platform.ts` (the product HTTP client: CSRF, tenant header, conditional reads)
- the import closure of those files, including `context/AppShellContext.tsx`

"Upstream" means DeepTutor's own API and WebSocket surface: `/api/*` except `/api/v1/*`, `/ws/*`, and `/files/*`. The product API is `/api/v1/*` only.

The product closure is enforced by `tests/product-upstream-calls.test.ts`. It walks the static import graph from each product entry point. It fails when the closure reaches a blocked module or contains a string literal that addresses an upstream route. The test passes at the end of W1.

## Named modules from the plan

| Module | Callers (direct) | Product screen? | Decision |
| --- | --- | --- | --- |
| `lib/book-api.ts` | `app/(workspace)/learning/books/*`, `components/chat/BookReferencePicker.tsx`, `components/chat/home/SessionActivityPanel.tsx`, `lib/book-progress.ts`, `hooks/useTopicSourceLibrary.ts` | No | Hidden in MVP (not reachable with `DEEPTUTOR_PRODUCT_ONLY`). Module unchanged. |
| `lib/use-book-stream.ts` | `app/(workspace)/learning/books/BooksRoute.tsx` | No | Hidden in MVP. Module unchanged. |
| `lib/mastery-ws.ts` | `hooks/useMasteryPathActivity.ts`, mastery study hooks | No | Hidden in MVP. Module unchanged. |
| `lib/quiz-judge.ts` | `components/quiz/QuizViewer.tsx` (chat and mastery quiz surfaces) | No | Hidden in MVP. Module unchanged. |
| `hooks/useKnowledgeProgress.ts` | `hooks/useKnowledgeBases.ts`, `components/knowledge/*` (utility knowledge-base screens) | No | Hidden in MVP. Calls `/ws/knowledge-bases/...` and `/api/knowledge-bases/tasks/...`. |
| `components/partners/PartnerChat.tsx` | `components/chat/home/ConsultationTabBody.tsx`, `app/(workspace)/partners/[partnerId]/page.tsx` | No | Hidden in MVP. |
| `features/chat/transport/*` (`UnifiedTurnClient`, `TurnRuntimeClient`, `socket`) | `features/chat/ChatStateAdapter.tsx`, `context/QuizFollowupContext.tsx`, `app/(workspace)/whisper`, `app/(workspace)/learning/books/components/BookChatPanel.tsx` | No | Hidden in MVP. The chat surface is upstream. `command-delivery.ts` is a pure helper that some upstream screens import. |

The named modules are not imported by any product entry point. The closure test proves it. No named module needed a code change in W1.

## Other upstream calls found

| Module | Call | Product screen? | Decision |
| --- | --- | --- | --- |
| `lib/auth.ts` | `/api/auth/login`, `/register`, `/status`, `/logout`, `/is_first_user` | Upstream sign-in pages only (`app/(auth)/login`, `app/(auth)/register`) | Product uses `/api/v1/auth/*` through `shared/api/platform.ts`. `/login` and `/register` redirect to `/signin` and `/signup` in product-only mode. |
| `lib/admin-api.ts` | `/api/auth/users*` | Upstream admin screens | Hidden in MVP. |
| `lib/workspaces-api.ts` | `/api/settings/workspace/*` | Called by `components/workspaces/WorkspaceNavigation.tsx` from the root layout on every page | **Rerouted**: `WorkspaceNavigation` removed from `app/layout.tsx`. Upstream workspace switcher no longer mounts. |
| `context/AppShellContext.tsx` | `GET /api/settings/ui` (language bootstrap) | Root layout, every page | **Removed**: the browser's own language choice is read locally. The server-saved language is no longer adopted on first visit. Cost: upstream pages stop inheriting a server-saved language. |
| `features/platform/learner/LearnerWorkspace.tsx` | Links to `/planner` (no such page) | Product learner screen | **Rerouted** to `/goals`, the product planner page. |
| `lib/session-api.ts`, `lib/session-archive.ts` | `/api/sessions*` | Settings > Archived chats (`/settings/archive`) | **Removed** with the chat surface it listed: the web app no longer has `/chat` or any chat-session UI, so archived rows had no page to open. Already-archived sessions stay in the backend and cannot be restored or purged from the web UI. Restoring the page also needs the mastery and reading label clients that were removed with it. |
| `shared/api/platform.ts` | `fetch("/api/v1/...")` with CSRF and tenant headers | Every product screen | Kept. It is the product client. The raw-`fetch` guard in `tests/architecture-contracts.test.ts` allow-lists this file. The product client skips the upstream workspace scope and 401 redirect on purpose. |

## Product-only mode (hides upstream screens)

Set `DEEPTUTOR_PRODUCT_ONLY=true` on the production web container. The deploy owner sets this value. Effects:

- `proxy.ts` returns 404 for every page that is not a product page. Framework internals and public files still pass. The product pages are listed in `PRODUCT_PAGE_ROOTS` in `lib/proxy-policy.ts`.
- `next.config.js` redirects `/` to `/learn`, `/login` to `/signin`, and `/register` to `/signup`.
- Without the flag, behavior is unchanged for local development.

## Caddy allowlist (for deploy)

From this audit, the product calls only `/api/v1/*`. The route allowlist for Caddy is:

- `/api/v1/*` to `api:8000`
- everything else to `web:3000`
- no other `/api/*`, no `/ws/*`, no `/files/*`

With that allowlist, upstream `/api/*` calls cannot reach the product API. The product API serves only `deeptutor.platform.app:create_app`.
