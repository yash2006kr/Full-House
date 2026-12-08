-- FULL HOUSE Competition Platform — PostgreSQL / Supabase Production Schema
-- Normalized transactional schema with strict uniqueness, foreign keys, and auditability

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Events
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'READY', 'RUNNING', 'PAUSED', 'ENDED')),
  checkpoint_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (checkpoint_status IN ('OPEN', 'FINALIZED')),
  checkpoint2_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (checkpoint2_status IN ('OPEN', 'FINALIZED')),
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  total_paused_ms BIGINT NOT NULL DEFAULT 0,
  ended_at TIMESTAMPTZ,
  checkpoint_deadline_at TIMESTAMPTZ,
  winner_team_id UUID,
  winner_confirmed_by_host BOOLEAN NOT NULL DEFAULT FALSE,
  won_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  common_access_code_hash TEXT,
  common_access_code_encrypted TEXT,
  common_access_code_version INTEGER NOT NULL DEFAULT 1,
  common_access_code_updated_at TIMESTAMPTZ,
  config_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Event Settings (1:1 with events)
CREATE TABLE IF NOT EXISTS event_settings (
  event_id UUID PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  timers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  gameplay_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  feedback_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  scoring_mode TEXT NOT NULL DEFAULT 'OFFICIAL_SRS' CHECK (scoring_mode IN ('OFFICIAL_SRS', 'POINTS_BASED')),
  scoring_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  tech_warz_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  tech_warz_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  leaderboard_visible BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Staff Users & Roles (Super Admin, Event Admin, Station Volunteer)
CREATE TABLE IF NOT EXISTS staff_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'EVENT_ADMIN', 'STATION_VOLUNTEER')),
  password_hash TEXT NOT NULL,
  access_code_hmac TEXT,
  assigned_station_id UUID,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Teams
CREATE TABLE IF NOT EXISTS teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  leader_email TEXT,
  pin_hash TEXT NOT NULL DEFAULT '',
  pin_hmac TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  state TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (state IN (
    'REGISTERED', 'UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT',
    'BINGO_OPEN', 'CHECKPOINT_2_WAIT', 'REVEAL_ACTIVE', 'FINISHED', 'ELIMINATED', 'EXPIRED'
  )),
  members_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  unlock_set_number INTEGER NOT NULL DEFAULT 1 CHECK (unlock_set_number BETWEEN 1 AND 3),
  round1_ready BOOLEAN NOT NULL DEFAULT FALSE,
  round1_ready_at TIMESTAMPTZ,
  logged_in_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ,
  unlock_started_at TIMESTAMPTZ,
  unlock_completed_at TIMESTAMPTZ,
  checkpoint_reached_at TIMESTAMPTZ,
  checkpoint_tx_seq BIGINT,
  checkpoint_rank INTEGER,
  qualification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (qualification_status IN ('PENDING', 'QUALIFIED', 'ELIMINATED')),
  checkpoint2_reached_at TIMESTAMPTZ,
  checkpoint2_rank INTEGER,
  checkpoint2_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (checkpoint2_status IN ('PENDING', 'QUALIFIED', 'ELIMINATED')),
  tab_warning_count INTEGER NOT NULL DEFAULT 0,
  elimination_reason TEXT,
  eliminated_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  time_extension_ms BIGINT NOT NULL DEFAULT 0,
  last_heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE events
  ADD CONSTRAINT fk_events_winner_team
  FOREIGN KEY (winner_team_id) REFERENCES teams(id) ON DELETE SET NULL;

-- 5. Team Sessions
CREATE TABLE IF NOT EXISTS team_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  device_info TEXT,
  ip_address TEXT,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Round 1 Unlock Questions (3 balanced riddle sets)
CREATE TABLE IF NOT EXISTS unlock_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  set_number INTEGER NOT NULL DEFAULT 1 CHECK (set_number BETWEEN 1 AND 3),
  question_order INTEGER NOT NULL CHECK (question_order BETWEEN 1 AND 5),
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  hint TEXT,
  dossier_tag TEXT NOT NULL,
  accepted_answers_json JSONB NOT NULL,
  normalization_json JSONB NOT NULL DEFAULT '{"trim":true,"caseInsensitive":true}'::jsonb,
  code_character TEXT NOT NULL,
  max_retries INTEGER NOT NULL DEFAULT 10,
  UNIQUE (event_id, set_number, question_order)
);

-- 7. Round 1 Unlock Attempts
CREATE TABLE IF NOT EXISTS unlock_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES unlock_questions(id) ON DELETE CASCADE,
  submitted_answer TEXT NOT NULL,
  is_correct BOOLEAN NOT NULL,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_unlock_team_question_correct
  ON unlock_attempts (team_id, question_id) WHERE is_correct = TRUE;

-- 8. Stations
CREATE TABLE IF NOT EXISTS stations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  location_label TEXT NOT NULL,
  description TEXT,
  UNIQUE (event_id, code)
);

-- 9. Tasks (25 cells: T01-T13, F01-F12)
CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('TECHNICAL', 'FUN')),
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  code_snippet TEXT,
  image_url TEXT,
  validation_type TEXT NOT NULL CHECK (validation_type IN ('TEXT', 'NUMERIC', 'MCQ', 'PHYSICAL')),
  accepted_answers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  normalization_json JSONB NOT NULL DEFAULT '{"trim":true,"caseInsensitive":true,"numericTolerance":0}'::jsonb,
  sequential_order INTEGER,
  cell_index INTEGER NOT NULL CHECK (cell_index BETWEEN 0 AND 24),
  station_id UUID REFERENCES stations(id) ON DELETE SET NULL,
  max_retries INTEGER NOT NULL DEFAULT 15,
  points_override INTEGER,
  UNIQUE (event_id, code),
  UNIQUE (event_id, cell_index)
);

-- 10. Task Attempts & Completions
CREATE TABLE IF NOT EXISTS task_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  submitted_answer TEXT,
  is_correct BOOLEAN NOT NULL,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS task_completions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  completed_by_type TEXT NOT NULL CHECK (completed_by_type IN ('TEAM_ANSWER', 'VOLUNTEER', 'ADMIN_OVERRIDE')),
  verifier_id UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  notes TEXT,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, task_id)
);

-- 11. Volunteer Approvals
CREATE TABLE IF NOT EXISTS volunteer_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  station_id UUID REFERENCES stations(id) ON DELETE SET NULL,
  volunteer_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  volunteer_name_snapshot TEXT,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'REVOKED')),
  notes TEXT,
  qr_token_id UUID,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11b. QR Verification Tokens & Volunteer Scan Audit Logs
CREATE TABLE IF NOT EXISTS qr_verification_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  station_id UUID REFERENCES stations(id) ON DELETE SET NULL,
  token_jti TEXT UNIQUE NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  consumed_by_volunteer_id UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS volunteer_scan_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  volunteer_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  volunteer_name_snapshot TEXT NOT NULL,
  station_id UUID REFERENCES stations(id) ON DELETE SET NULL,
  team_id UUID REFERENCES teams(id) ON DELETE SET NULL,
  task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  qr_token_id UUID REFERENCES qr_verification_tokens(id) ON DELETE SET NULL,
  scan_outcome TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Fragments & Placements
CREATE TABLE IF NOT EXISTS fragments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  opaque_id TEXT UNIQUE NOT NULL,
  correct_slot INTEGER NOT NULL CHECK (correct_slot BETWEEN 0 AND 15),
  assigned_task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  is_final_sealed BOOLEAN NOT NULL DEFAULT FALSE,
  asset_path TEXT NOT NULL,
  UNIQUE (event_id, correct_slot),
  UNIQUE (event_id, assigned_task_id)
);

CREATE TABLE IF NOT EXISTS fragment_unlocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  fragment_id UUID NOT NULL REFERENCES fragments(id) ON DELETE CASCADE,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, fragment_id)
);

CREATE TABLE IF NOT EXISTS puzzle_placements (
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 0 AND 15),
  fragment_id UUID NOT NULL REFERENCES fragments(id) ON DELETE CASCADE,
  rotation_deg INTEGER NOT NULL DEFAULT 0,
  mirror_h BOOLEAN NOT NULL DEFAULT FALSE,
  mirror_v BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, slot_index),
  UNIQUE (team_id, fragment_id)
);

-- 13. Checkpoints & Feedback
CREATE TABLE IF NOT EXISTS checkpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  checkpoint_number INTEGER NOT NULL DEFAULT 1,
  finalized_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  elimination_count INTEGER NOT NULL,
  policy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  snapshot_json JSONB NOT NULL,
  finalized_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feedback_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID UNIQUE NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  responses_json JSONB NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Immutable Point Ledger
CREATE TABLE IF NOT EXISTS point_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason_type TEXT NOT NULL,
  penalty_type TEXT,
  activity_ref TEXT,
  previous_score INTEGER,
  new_score INTEGER,
  reference_id TEXT,
  notes TEXT,
  actor_id UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  reversed_entry_id UUID REFERENCES point_ledger(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS event_access_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  code_ciphertext TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  reason TEXT,
  emergency_override BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS team_tab_warnings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  session_id UUID,
  warning_number INTEGER NOT NULL CHECK (warning_number BETWEEN 1 AND 3),
  detection_type TEXT NOT NULL DEFAULT 'VISIBILITY_HIDDEN',
  relevant_round TEXT NOT NULL,
  penalty_applied INTEGER NOT NULL DEFAULT 0,
  resulting_warning_count INTEGER NOT NULL,
  previous_score INTEGER NOT NULL DEFAULT 0,
  new_score INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, warning_number)
);

CREATE TABLE IF NOT EXISTS question_retry_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  attempt_id TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('ROUND1_UNLOCK', 'ROUND2_TASK')),
  question_id TEXT NOT NULL,
  question_label TEXT NOT NULL,
  retry_number INTEGER NOT NULL,
  penalty_applied INTEGER NOT NULL DEFAULT 0,
  previous_score INTEGER NOT NULL DEFAULT 0,
  new_score INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. Audit Logs, Recovery Snapshots & Activity Timeline
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  actor_id UUID,
  actor_role TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target_team_id UUID REFERENCES teams(id) ON DELETE SET NULL,
  reason TEXT,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recovery_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  snapshot_json JSONB NOT NULL,
  created_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS team_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID REFERENCES teams(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for live competition query throughput
CREATE INDEX IF NOT EXISTS idx_teams_event_state ON teams(event_id, state);
CREATE INDEX IF NOT EXISTS idx_completions_team ON task_completions(team_id) WHERE revoked = FALSE;
CREATE INDEX IF NOT EXISTS idx_point_ledger_team ON point_ledger(team_id);
CREATE INDEX IF NOT EXISTS idx_activity_event_time ON team_activity(event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_event_time ON audit_logs(event_id, created_at DESC);
