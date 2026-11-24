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
