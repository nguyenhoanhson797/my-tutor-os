-- Conceptual PostgreSQL schema starter; review and migrate before production.
-- Tenant-aware foreign keys and constraints are abbreviated for readability.

CREATE TABLE users (
  id UUID PRIMARY KEY,
  email CITEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenants (
  id UUID PRIMARY KEY,
  tenant_type TEXT NOT NULL CHECK (tenant_type IN ('personal','organization')),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenant_memberships (
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  user_id UUID NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE courses (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  owner_user_id UUID REFERENCES users(id),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  visibility TEXT NOT NULL DEFAULT 'private',
  status TEXT NOT NULL DEFAULT 'draft',
  current_draft_revision INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug),
  UNIQUE (tenant_id, id)
);

CREATE TABLE course_releases (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  course_id UUID NOT NULL,
  release_number INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  package_format_version TEXT NOT NULL,
  license_expression TEXT,
  published_by UUID NOT NULL REFERENCES users(id),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  snapshot JSONB NOT NULL,
  UNIQUE (course_id, release_number),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id)
);

CREATE TABLE enrollments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  learner_user_id UUID NOT NULL REFERENCES users(id),
  course_release_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_release_id) REFERENCES course_releases(tenant_id, id)
);

CREATE TABLE lesson_progress (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  enrollment_id UUID NOT NULL,
  lesson_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started',
  last_block_id TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (enrollment_id, lesson_id),
  FOREIGN KEY (tenant_id, enrollment_id) REFERENCES enrollments(tenant_id, id)
);

CREATE TABLE assessment_attempts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  enrollment_id UUID NOT NULL,
  assessment_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL,
  response_payload JSONB NOT NULL,
  score NUMERIC(7,4),
  grading_mode TEXT NOT NULL,
  scoring_policy_version TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  graded_at TIMESTAMPTZ,
  FOREIGN KEY (tenant_id, enrollment_id) REFERENCES enrollments(tenant_id, id)
);

CREATE TABLE learning_goals (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  user_id UUID NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT,
  target_date DATE,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE mastery_evidence (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  user_id UUID NOT NULL REFERENCES users(id),
  skill_id TEXT NOT NULL,
  evidence_type TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  score NUMERIC(7,4),
  confidence NUMERIC(5,4),
  evidence_at TIMESTAMPTZ NOT NULL,
  rule_version TEXT NOT NULL
);

CREATE TABLE learning_events (
  event_id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  actor_user_id UUID NOT NULL REFERENCES users(id),
  event_type TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  processed_at TIMESTAMPTZ
);

CREATE INDEX idx_courses_tenant_status ON courses(tenant_id, status);
CREATE INDEX idx_releases_course ON course_releases(tenant_id, course_id, release_number DESC);
CREATE INDEX idx_enrollments_learner ON enrollments(tenant_id, learner_user_id, enrolled_at DESC);
CREATE INDEX idx_mastery_user_skill ON mastery_evidence(tenant_id, user_id, skill_id, evidence_at DESC);
CREATE INDEX idx_learning_events_unprocessed ON learning_events(occurred_at) WHERE processed_at IS NULL;

-- Production follow-up:
-- * Include tenant_id in all unique keys/FKs where appropriate.
-- * Add RLS or equivalent defense in depth, and still enforce authorization in services.
-- * Add grants, assets, modules/lessons, block progress, learner notes, agent memory/tasks,
--   idempotency/outbox/audit, moderation, and billing tables.
-- * Do not expose assessment answer keys in published learner payloads.
