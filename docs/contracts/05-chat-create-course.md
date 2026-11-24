# Contract 05 — Create a course from chat

Owner decision: the tutor agent can build a whole course, and from chat it can switch itself into
build mode when the request needs it. The agent only **stages**; a person accepts.

## Flow

1. Home chat (`task_type: "home_chat"`, always send a `conversation_id`). The person asks for a course.
2. The model calls `mode.switch {mode: "build"}`. With no course yet, build mode offers only
   `propose.create_course` (plus `ask_user`, `skill.read`, `mode.switch`). A person without a creator
   role gets a plain refusal as the tool result and the model says so; nothing is staged.
3. The model calls `propose.create_course`. The task finishes with `output.proposal` of kind
   `create_course` (below). **No course exists yet.**
4. The person accepts: `POST /proposals/{proposal.id}/accept` (no `If-Match` needed for this kind).
   The server creates the course owned by the accepting user in their tenant.
5. The next home-chat turn **in the same conversation** is bound by the server to that course.
   Build mode now offers the course-bound tools (`propose.add_module|add_lesson|add_block|update_block|move|remove`,
   `quiz.generate`) and not `propose.create_course`. Those proposals are ordinary op proposals on the
   new course and are accepted exactly like builder-chat ones (`If-Match` = course revision).

Where the course id comes from: never from the model or the client. It is allocated by the accept
(`created_course_id`), and a later turn reads it from the person's **own** accepted proposal on that
conversation, re-checking `course.edit`. If the person can no longer edit it, the turn runs without a course.

## Proposal payload (`task.output.proposal`, kind `create_course`)

```json
{
  "id": "<task id = proposal id>",
  "kind": "create_course",
  "status": "pending",
  "course_id": null,
  "base_revision": 0,
  "summary": "Create course Basic Python (2 modules, 4 lessons)",
  "audience": "Complete beginners",
  "created_at": "2026-11-24T10:00:00+00:00",
  "course": {
    "title": "Basic Python",
    "description": "A first course in Python.\n\nAudience: Complete beginners",
    "level": "beginner",
    "modules": [
      {"id": "<uuid>", "title": "Getting started", "position": 0,
       "lessons": [{"id": "<uuid>", "title": "What is Python", "position": 0, "blocks": []}]}
    ]
  },
  "ops": [{"op": "create_course", "course": { "...same object as course..." }}]
}
```

`status`: `pending` | `accepted` | `discarded`. After accept the same object gains
`"status": "accepted"` and `"created_course_id": "<uuid>"`. Op proposals (add module, add lesson, …)
have no `kind` key; treat a missing `kind` as `"ops"`.

The stream also emits `proposal {base_revision: 0, summary, ops: 1}` when it is staged.

## Endpoints

- `POST /proposals/{id}/accept` on a create proposal → `200`
  `{"proposal": {…status: "accepted", created_course_id}, "course": {"id", "title", "revision"}, "revision", "content"}`.
  Retrying returns the same course (idempotent); it never creates a second one.
  Errors: `404 not_found` (not yours / other tenant), `403 forbidden` (creator role withdrawn), `409 conflict` (discarded).
- `POST /proposals/{id}/discard` → `200` the proposal with `status: "discarded"`; `409` if already accepted/discarded.
- A create proposal is **not** listed by `GET /courses/{id}/proposals` (no course yet): render it from the
  home-chat task's `output.proposal`.

After a successful accept, open the builder at `course.id`.

## Tool arguments the model sends (`propose.create_course`; provider-safe name `propose_create_course`)

`title` (required), `summary` (required), `audience`, `level` (`beginner|intermediate|advanced`),
`outline`: `[{title, lessons: [title | {title}]}]` (≤ 20 modules, ≤ 20 lessons each). Any `course_id`,
`tenant_id` or owner the model adds is ignored.

## Learning-path proposals (`kind: "path"`)

Staged from home chat in build mode (no course needed). Needs a creator role; a learner is refused
at `mode.switch` and in every tool. Tools: reads `path.courses` (the person's own published releases)
and `path.list` (their own paths); staged edits `propose.create_path`, `propose.path_add_course`,
`propose.path_remove_course`, `propose.path_reorder`. One proposal per turn: a turn that stages course
edits cannot also stage a path (the tool says so) and the reverse.

```json
{
  "id": "<task id = proposal id>",
  "kind": "path",
  "status": "pending",
  "course_id": null,
  "path_id": null,
  "base_revision": 0,
  "summary": "Create path Python track (2 courses)",
  "created_at": "2026-11-24T10:00:00+00:00",
  "path": {"title": "Python track", "description": "", "topic": "", "level": "beginner"},
  "ops": [
    {"op": "create_path", "path": {"title": "Python track", "description": "", "topic": "", "level": "beginner"}},
    {"op": "add_course", "release_id": "<uuid>", "index": null, "note": null}
  ]
}
```

- New path: `path_id` is null, `path` is set and the first op is `create_path`. Existing path:
  `path_id` is one of the person's own paths, `path` is null, `base_revision` is the path revision when staged.
- Ops: `add_course {release_id, index|null, note|null}`, `remove_course {release_id}`,
  `move_course {release_id, index}`.
- Accept: `POST /proposals/{id}/accept` (no `If-Match`) → `{"proposal": {…status: "accepted", created_path_id?}, "path": {"id","title","revision","item_count"}}`.
  A new path is created private, owned by the accepting user in their tenant. Ops are replayed on the path's
  **current** items: if one no longer fits the response is `409` with `code: "proposal_stale"` and the proposal
  becomes `stale` (it can still be discarded). Another tenant or another owner gets `404 not_found`.
- Discard: `POST /proposals/{id}/discard` (allowed while `pending` or `stale`).
- Like a create-course proposal, a path proposal is not listed by `GET /courses/{id}/proposals`: render it
  from the chat task's `output.proposal`.

## Metadata edits (ordinary op proposals, no `kind`)

`propose.update_course {title?, description?, level?}` stages `{"op": "update_course", "patch": {...}}`;
`propose.update_module {module_id, patch}` stages `update_module`; `propose.update_lesson {lesson_id, patch}`
stages `update_lesson`. They are accepted like any other op proposal (`If-Match` = course revision). Only
title, description and level can be changed on the course (not visibility, cover or license); a module takes
`title, objectives, estimated_minutes, difficulty`; a lesson also `topics`. `update_course` is also accepted by
`POST /courses/{id}/ops`.

## After the accept: the result, the open button and the next turn

`POST /proposals/{id}/accept` now also returns `target`, the course or path the accept made or changed:
`{"kind": "course" | "path", "id": "<uuid>", "title": "...", "action": "created" | "updated"}`, plus `lesson_id` when an accept edited exactly one lesson (the card then also offers "Open lesson", `?lesson=<id>` on the builder). The same
`target` is stored on the proposal (`output.proposal.target`) once it is accepted, so a reload draws the result
too. A new-course accept may also return `build: {task_id}` when it starts a background build; the card shows
"Building your course..." for it. The card then offers "Open course" (`/create/courses/{id}/builder`) or
"Open path" (`/create/paths/{id}`); the links come from `shared/studio/links.ts`.

The next turn in the same conversation is told what was accepted: the home chat's context carries
`accepted: [{kind, id, title}]` (the person's own accepted targets on that conversation, newest first, at most
five). A create-course proposal still binds the conversation to its course as before.

## What the card draws before the accept: `preview`

The `proposal` event carries `preview` next to `summary` and `changes`, so the card can show more than one line:

- a new course: `{"outline": [{"title": "<module>", "lessons": ["<lesson>", ...]}, ...]}`, read from the staged
  course (the first module opens, the rest are collapsed);
- a learning path: `{"before": ["<course title>", ...], "after": ["<course title>", ...]}`, stored on the proposal
  when it is staged;
- a course edit (`update_course|module|lesson`): `{"fields": [{"scope": "course|module|lesson", "field": "title",
  "before": "...", "after": "..."}]}`, stored on the proposal when it is staged.

The same `preview` (and `target` once accepted) is returned by `GET /agent/conversations/{id}` on the
answer that staged it, so a pending card survives a reload. A proposal that was discarded is not returned.

## `app.open`: a button, not a jump

`app.open {kind: "course" | "path", id}` is in the home chat's allowlist and in chat and build modes (not teach,
not recommend). The server resolves the id before anything is shown: a course needs `course.edit`, a path needs
the owner's manage check; any other id is the same plain "not available" answer. On success the turn emits
`navigate {kind, id, title}` and stores the target in `output.navigations` (at most five). The chat draws each
as an "Open <title>" button. Nothing moves until the person presses it. The event and the stored list come from
the shared tool host, so the deepagents and tool-loop engines emit the same events.

## What a turn kept: `remembered`

When the write phase has stored the facts a turn staged (`store_remembered`), it publishes `remembered {items:
[{category, text}]}`, the kept list, not the staged one. The chat draws it as "Saved to your memory" under the
answer. A reload draws it from `GET /agent/conversations/{id}` (`remembered` on the answer).

Event types `navigate` and `remembered` are allowed by migration `0029_agent_navigation_events`.
