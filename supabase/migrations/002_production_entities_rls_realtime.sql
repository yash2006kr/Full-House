-- FULL HOUSE Competition Platform — Migration 002
-- Production Entity Completeness, RLS Policies, Realtime Publication, and Storage Bucket

-- ============================================================================
-- 1. Additional Normalized Production Entities & Compatibility Columns
-- ============================================================================

ALTER TABLE events ADD COLUMN IF NOT EXISTS tx_counter BIGINT NOT NULL DEFAULT 0;
ALTER TABLE event_settings ADD COLUMN IF NOT EXISTS poster_path TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS rollback_data JSONB;
ALTER TABLE volunteer_scan_logs
  ADD COLUMN IF NOT EXISTS team_name TEXT,
  ADD COLUMN IF NOT EXISTS task_code TEXT,
  ADD COLUMN IF NOT EXISTS task_title TEXT,
  ADD COLUMN IF NOT EXISTS outcome TEXT;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS points_cache INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS staff_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  member_order INTEGER NOT NULL DEFAULT 1,
  full_name TEXT NOT NULL,
  email TEXT,
  role_label TEXT NOT NULL DEFAULT 'MEMBER',
  is_leader BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, member_order)
);

CREATE TABLE IF NOT EXISTS team_readiness (
  team_id UUID PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  ready BOOLEAN NOT NULL DEFAULT FALSE,
  ready_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS team_presence (
  team_id UUID PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  session_id UUID REFERENCES team_sessions(id) ON DELETE SET NULL,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  active_route TEXT,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS unlock_question_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  set_number INTEGER NOT NULL CHECK (set_number BETWEEN 1 AND 3),
  title TEXT NOT NULL,
  description TEXT,
  passcode_length INTEGER NOT NULL DEFAULT 5,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, set_number)
);

CREATE TABLE IF NOT EXISTS question_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('ROUND1_UNLOCK', 'ROUND2_TASK')),
  question_id UUID NOT NULL,
  submitted_answer TEXT,
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  retry_number INTEGER NOT NULL DEFAULT 0,
  penalty_applied INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS volunteer_accounts (
  id UUID PRIMARY KEY REFERENCES staff_users(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  access_code_ciphertext TEXT,
  access_code_version INTEGER NOT NULL DEFAULT 1,
  assigned_station_id UUID REFERENCES stations(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS volunteer_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  volunteer_id UUID NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (volunteer_id, station_id)
);

CREATE TABLE IF NOT EXISTS volunteer_scans (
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

CREATE TABLE IF NOT EXISTS event_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID UNIQUE NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  final_rank INTEGER,
  is_winner BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  elapsed_ms BIGINT,
  final_score INTEGER NOT NULL DEFAULT 0,
  tasks_completed_count INTEGER NOT NULL DEFAULT 0,
  fragments_placed_count INTEGER NOT NULL DEFAULT 0,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS warning_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  session_id UUID REFERENCES team_sessions(id) ON DELETE SET NULL,
  warning_number INTEGER NOT NULL CHECK (warning_number BETWEEN 1 AND 10),
  detection_type TEXT NOT NULL DEFAULT 'VISIBILITY_HIDDEN',
  relevant_round TEXT NOT NULL,
  penalty_applied INTEGER NOT NULL DEFAULT 0,
  resulting_warning_count INTEGER NOT NULL,
  reversed_at TIMESTAMPTZ,
  reversed_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  target_scope TEXT NOT NULL DEFAULT 'ALL' CHECK (target_scope IN ('ALL', 'TEAM', 'STAFF', 'VOLUNTEER')),
  target_team_id UUID REFERENCES teams(id) ON DELETE CASCADE,
  severity TEXT NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL', 'SUCCESS')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tech_warz_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  points INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  recorded_by UUID REFERENCES staff_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. Performance & Uniqueness Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_teams_event_state ON teams(event_id, state);
CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_event_leader_email_active
  ON teams(event_id, LOWER(leader_email))
  WHERE leader_email IS NOT NULL AND leader_email <> '';
CREATE INDEX IF NOT EXISTS idx_task_completions_team_active ON task_completions(team_id) WHERE revoked = FALSE;
CREATE INDEX IF NOT EXISTS idx_point_ledger_team_created ON point_ledger(team_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_event_created ON audit_logs(event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_volunteer_scans_event_created ON volunteer_scans(event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_team_presence_event ON team_presence(event_id, is_online, last_heartbeat_at DESC);

-- ============================================================================
-- 3. Public Sanitized Leaderboard View (No Emails, Hashes, Secrets, or PII)
-- ============================================================================

CREATE OR REPLACE VIEW public_leaderboard_teams AS
SELECT
  t.id,
  t.event_id,
  t.team_code,
  t.name,
  t.is_demo,
  t.state,
  t.round1_ready,
  t.checkpoint_rank,
  t.qualification_status,
  t.checkpoint2_rank,
  t.checkpoint2_status,
  t.tab_warning_count,
  t.elimination_reason,
  t.finished_at,
  t.logged_in_at,
  COALESCE(p.is_online, FALSE) AS is_online,
  p.last_heartbeat_at,
  COALESCE(er.final_score, 0) AS final_score,
  COALESCE(er.is_winner, FALSE) AS is_winner
FROM teams t
LEFT JOIN team_presence p ON p.team_id = t.id
LEFT JOIN event_results er ON er.team_id = t.id;

-- ============================================================================
-- 4. Row-Level Security (RLS) on Every Application Table
-- ============================================================================
-- Edge Functions use the Supabase Service Role key (which bypasses RLS cleanly
-- after enforcing signed HMAC team/admin/volunteer authorization).
-- Direct anon/browser client access is strictly read-only on non-sensitive
-- live sync metadata and completely blocked on secrets, emails, hashes, and writes.

DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'events', 'event_settings', 'staff_users', 'staff_sessions',
    'teams', 'team_members', 'team_sessions', 'team_readiness', 'team_presence',
    'unlock_question_sets', 'unlock_questions', 'unlock_attempts', 'question_attempts',
    'stations', 'tasks', 'task_attempts', 'task_completions',
    'volunteer_accounts', 'volunteer_assignments', 'volunteer_approvals',
    'qr_verification_tokens', 'volunteer_scan_logs', 'volunteer_scans',
    'fragments', 'fragment_unlocks', 'puzzle_placements',
    'checkpoints', 'feedback_responses', 'point_ledger',
    'event_access_codes', 'team_tab_warnings', 'warning_events',
    'question_retry_events', 'audit_logs', 'recovery_snapshots',
    'team_activity', 'event_results', 'notifications', 'tech_warz_scores'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

-- Public read-only policies strictly for non-sensitive live state / realtime triggers:
DROP POLICY IF EXISTS "public_read_events" ON events;
CREATE POLICY "public_read_events" ON events
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "public_read_event_settings" ON event_settings;
CREATE POLICY "public_read_event_settings" ON event_settings
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "public_read_event_results" ON event_results;
CREATE POLICY "public_read_event_results" ON event_results
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "public_read_team_presence" ON team_presence;
CREATE POLICY "public_read_team_presence" ON team_presence
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "public_read_team_readiness" ON team_readiness;
CREATE POLICY "public_read_team_readiness" ON team_readiness
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "public_read_checkpoints" ON checkpoints;
CREATE POLICY "public_read_checkpoints" ON checkpoints
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "public_read_notifications" ON notifications;
CREATE POLICY "public_read_notifications" ON notifications
  FOR SELECT TO anon, authenticated
  USING (target_scope = 'ALL');

-- Note: Sensitive tables (`teams`, `staff_users`, `staff_sessions`, `team_sessions`,
-- `event_access_codes`, `unlock_questions`, `tasks`, `qr_verification_tokens`,
-- `audit_logs`, `recovery_snapshots`, etc.) have NO `anon`/`authenticated` SELECT or write
-- policies, forcing all reads/mutations through authenticated Edge Functions (`service_role`).

GRANT SELECT ON public_leaderboard_teams TO anon, authenticated;

-- ============================================================================
-- 5. Supabase Storage Bucket & Policies (`poster-fragments`)
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'poster-fragments',
  'poster-fragments',
  FALSE,
  10485760,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

-- Private bucket: only Edge Functions using `service_role` upload/read fragment assets
-- after verifying unlock eligibility (`fragment_unlocks`) or staff role.

-- ============================================================================
-- 6. Supabase Realtime Publication
-- ============================================================================

DO $$
DECLARE
  rt_tbl TEXT;
  rt_tables TEXT[] := ARRAY[
    'events',
    'event_settings',
    'event_results',
    'team_presence',
    'team_readiness',
    'checkpoints',
    'notifications'
  ];
BEGIN
  FOREACH rt_tbl IN ARRAY rt_tables LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = rt_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE %I', rt_tbl);
    END IF;
  END LOOP;
END $$;
