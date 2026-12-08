import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export const db = new DatabaseSync(config.dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

function hasColumn(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'READY', 'RUNNING', 'PAUSED', 'ENDED')),
      checkpoint_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (checkpoint_status IN ('OPEN', 'FINALIZED')),
      checkpoint2_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (checkpoint2_status IN ('OPEN', 'FINALIZED')),
      started_at TEXT,
      paused_at TEXT,
      total_paused_ms INTEGER NOT NULL DEFAULT 0,
      ended_at TEXT,
      checkpoint_deadline_at TEXT,
      winner_team_id TEXT,
      won_at TEXT,
      winner_confirmed_by_host INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      common_access_code_hash TEXT,
      common_access_code_encrypted TEXT,
      common_access_code_version INTEGER NOT NULL DEFAULT 1,
      common_access_code_updated_at TEXT,
      config_frozen INTEGER NOT NULL DEFAULT 0,
      tx_counter INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_settings (
      event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
      branding_json TEXT NOT NULL,
      timers_json TEXT NOT NULL,
      gameplay_json TEXT NOT NULL,
      feedback_json TEXT NOT NULL,
      scoring_mode TEXT NOT NULL DEFAULT 'OFFICIAL_SRS' CHECK (scoring_mode IN ('OFFICIAL_SRS', 'POINTS_BASED')),
      scoring_rules_json TEXT NOT NULL,
      tech_warz_enabled INTEGER NOT NULL DEFAULT 0,
      tech_warz_config_json TEXT NOT NULL,
      leaderboard_visible INTEGER NOT NULL DEFAULT 1,
      poster_path TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_users (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'EVENT_ADMIN', 'STATION_VOLUNTEER')),
      password_hash TEXT NOT NULL,
      access_code_hmac TEXT UNIQUE,
      assigned_station_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stations (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      location_label TEXT NOT NULL,
      description TEXT,
      UNIQUE (event_id, code)
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      leader_email TEXT,
      pin_hash TEXT NOT NULL DEFAULT '',
      pin_hmac TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'REGISTERED',
      members_json TEXT NOT NULL DEFAULT '[]',
      unlock_set_number INTEGER NOT NULL DEFAULT 1,
      round1_ready INTEGER NOT NULL DEFAULT 0,
      round1_ready_at TEXT,
      logged_in_at TEXT,
      last_activity_at TEXT,
      unlock_started_at TEXT,
      unlock_completed_at TEXT,
      checkpoint_reached_at TEXT,
      checkpoint_tx_seq INTEGER,
      checkpoint_rank INTEGER,
      qualification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (qualification_status IN ('PENDING', 'QUALIFIED', 'ELIMINATED')),
      checkpoint2_reached_at TEXT,
      checkpoint2_rank INTEGER,
      checkpoint2_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (checkpoint2_status IN ('PENDING', 'QUALIFIED', 'ELIMINATED')),
      tab_warning_count INTEGER NOT NULL DEFAULT 0,
      elimination_reason TEXT,
      eliminated_at TEXT,
      finished_at TEXT,
      time_extension_ms INTEGER NOT NULL DEFAULT 0,
      last_heartbeat_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_sessions (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL,
      device_info TEXT,
      ip_address TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS unlock_questions (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      set_number INTEGER NOT NULL DEFAULT 1 CHECK (set_number BETWEEN 1 AND 3),
      question_order INTEGER NOT NULL CHECK (question_order BETWEEN 1 AND 5),
      title TEXT NOT NULL,
      dossier_tag TEXT NOT NULL,
      prompt TEXT NOT NULL,
      hint TEXT,
      accepted_answers_json TEXT NOT NULL,
      normalization_json TEXT NOT NULL,
      code_character TEXT NOT NULL,
      max_retries INTEGER NOT NULL DEFAULT 10,
      UNIQUE (event_id, set_number, question_order)
    );

    CREATE TABLE IF NOT EXISTS unlock_attempts (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES unlock_questions(id) ON DELETE CASCADE,
      submitted_answer TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_unlock_team_question_correct
      ON unlock_attempts (team_id, question_id) WHERE is_correct = 1;

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('TECHNICAL', 'FUN')),
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      code_snippet TEXT,
      image_url TEXT,
      validation_type TEXT NOT NULL CHECK (validation_type IN ('TEXT', 'NUMERIC', 'MCQ', 'PHYSICAL')),
      accepted_answers_json TEXT NOT NULL DEFAULT '[]',
      options_json TEXT NOT NULL DEFAULT '[]',
      normalization_json TEXT NOT NULL DEFAULT '{"trim":true,"caseInsensitive":true,"numericTolerance":0}',
      sequential_order INTEGER,
      cell_index INTEGER NOT NULL CHECK (cell_index BETWEEN 0 AND 24),
      station_id TEXT REFERENCES stations(id) ON DELETE SET NULL,
      max_retries INTEGER NOT NULL DEFAULT 15,
      points_override INTEGER,
      UNIQUE (event_id, code),
      UNIQUE (event_id, cell_index)
    );

    CREATE TABLE IF NOT EXISTS task_attempts (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      submitted_answer TEXT,
      is_correct INTEGER NOT NULL,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_completions (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      completed_by_type TEXT NOT NULL CHECK (completed_by_type IN ('TEAM_ANSWER', 'VOLUNTEER', 'ADMIN_OVERRIDE')),
      verifier_id TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      notes TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT NOT NULL,
      UNIQUE (team_id, task_id)
    );

    CREATE TABLE IF NOT EXISTS team_task_overrides (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      force_unlocked INTEGER NOT NULL DEFAULT 0,
      force_locked INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (team_id, task_id)
    );

    CREATE TABLE IF NOT EXISTS qr_verification_tokens (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      token_jti TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      consumed_by_volunteer_id TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_approvals (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      station_id TEXT REFERENCES stations(id) ON DELETE SET NULL,
      volunteer_id TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      volunteer_name_snapshot TEXT,
      qr_token_id TEXT,
      decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'REVOKED')),
      notes TEXT,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_scan_logs (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      volunteer_id TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      volunteer_name TEXT NOT NULL,
      station_id TEXT REFERENCES stations(id) ON DELETE SET NULL,
      team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
      team_name TEXT,
      task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      task_code TEXT,
      task_title TEXT,
      outcome TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fragments (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      opaque_id TEXT UNIQUE NOT NULL,
      correct_slot INTEGER NOT NULL CHECK (correct_slot BETWEEN 0 AND 15),
      assigned_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      is_final_sealed INTEGER NOT NULL DEFAULT 0,
      asset_path TEXT NOT NULL,
      UNIQUE (event_id, correct_slot),
      UNIQUE (event_id, assigned_task_id)
    );

    CREATE TABLE IF NOT EXISTS fragment_unlocks (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      fragment_id TEXT NOT NULL REFERENCES fragments(id) ON DELETE CASCADE,
      unlocked_at TEXT NOT NULL,
      UNIQUE (team_id, fragment_id)
    );

    CREATE TABLE IF NOT EXISTS puzzle_placements (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 0 AND 15),
      fragment_id TEXT NOT NULL REFERENCES fragments(id) ON DELETE CASCADE,
      rotation_deg INTEGER NOT NULL DEFAULT 0,
      mirror_h INTEGER NOT NULL DEFAULT 0,
      mirror_v INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (team_id, slot_index),
      UNIQUE (team_id, fragment_id)
    );

    CREATE TABLE IF NOT EXISTS checkpoints (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      checkpoint_number INTEGER NOT NULL DEFAULT 1,
      finalized_by TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      elimination_count INTEGER NOT NULL,
      policy_json TEXT,
      snapshot_json TEXT NOT NULL,
      finalized_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS feedback_responses (
      id TEXT PRIMARY KEY,
      team_id TEXT UNIQUE NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      responses_json TEXT NOT NULL,
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS point_ledger (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      delta INTEGER NOT NULL,
      reason_type TEXT NOT NULL,
      penalty_type TEXT,
      activity_ref TEXT,
      previous_score INTEGER,
      new_score INTEGER,
      reference_id TEXT,
      notes TEXT,
      actor_id TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      reversed_entry_id TEXT REFERENCES point_ledger(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_access_codes (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      code_hash TEXT NOT NULL,
      code_ciphertext TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      reason TEXT,
      emergency_override INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_tab_warnings (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      session_id TEXT,
      warning_number INTEGER NOT NULL CHECK (warning_number BETWEEN 1 AND 3),
      detection_type TEXT NOT NULL DEFAULT 'VISIBILITY_HIDDEN',
      relevant_round TEXT NOT NULL,
      penalty_applied INTEGER NOT NULL DEFAULT 0,
      resulting_warning_count INTEGER NOT NULL,
      previous_score INTEGER NOT NULL DEFAULT 0,
      new_score INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (team_id, warning_number)
    );

    CREATE TABLE IF NOT EXISTS question_retry_events (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      attempt_id TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('ROUND1_UNLOCK', 'ROUND2_TASK')),
      question_id TEXT NOT NULL,
      question_label TEXT NOT NULL,
      retry_number INTEGER NOT NULL,
      penalty_applied INTEGER NOT NULL DEFAULT 0,
      previous_score INTEGER NOT NULL DEFAULT 0,
      new_score INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      actor_id TEXT,
      actor_role TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      target_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
      reason TEXT,
      before_state TEXT,
      after_state TEXT,
      rollback_data TEXT,
      rolled_back_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recovery_snapshots (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_by TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_activity (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tech_warz_scores (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      stage TEXT NOT NULL CHECK (stage IN ('SPEED_KILL', 'DEBUG_OR_DIE', 'REVEAL_DEFENSE', 'JUDGES')),
      score INTEGER NOT NULL,
      max_score INTEGER NOT NULL DEFAULT 100,
      judge_name TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Safe incremental column migrations for pre-existing databases
  const safeAlters: Array<[string, string, string]> = [
    ['events', 'checkpoint2_status', "ALTER TABLE events ADD COLUMN checkpoint2_status TEXT NOT NULL DEFAULT 'OPEN'"],
    ['events', 'winner_confirmed_by_host', 'ALTER TABLE events ADD COLUMN winner_confirmed_by_host INTEGER NOT NULL DEFAULT 0'],
    ['events', 'is_demo', 'ALTER TABLE events ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0'],
    ['events', 'common_access_code_hash', 'ALTER TABLE events ADD COLUMN common_access_code_hash TEXT'],
    ['events', 'common_access_code_encrypted', 'ALTER TABLE events ADD COLUMN common_access_code_encrypted TEXT'],
    ['events', 'common_access_code_version', 'ALTER TABLE events ADD COLUMN common_access_code_version INTEGER NOT NULL DEFAULT 1'],
    ['events', 'common_access_code_updated_at', 'ALTER TABLE events ADD COLUMN common_access_code_updated_at TEXT'],
    ['staff_users', 'access_code_hmac', 'ALTER TABLE staff_users ADD COLUMN access_code_hmac TEXT'],
    ['staff_users', 'deleted_at', 'ALTER TABLE staff_users ADD COLUMN deleted_at TEXT'],
    ['teams', 'leader_email', 'ALTER TABLE teams ADD COLUMN leader_email TEXT'],
    ['teams', 'pin_hmac', 'ALTER TABLE teams ADD COLUMN pin_hmac TEXT'],
    ['teams', 'is_demo', 'ALTER TABLE teams ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0'],
    ['teams', 'tab_warning_count', 'ALTER TABLE teams ADD COLUMN tab_warning_count INTEGER NOT NULL DEFAULT 0'],
    ['teams', 'elimination_reason', 'ALTER TABLE teams ADD COLUMN elimination_reason TEXT'],
    ['teams', 'eliminated_at', 'ALTER TABLE teams ADD COLUMN eliminated_at TEXT'],
    ['point_ledger', 'penalty_type', 'ALTER TABLE point_ledger ADD COLUMN penalty_type TEXT'],
    ['point_ledger', 'activity_ref', 'ALTER TABLE point_ledger ADD COLUMN activity_ref TEXT'],
    ['point_ledger', 'previous_score', 'ALTER TABLE point_ledger ADD COLUMN previous_score INTEGER'],
    ['point_ledger', 'new_score', 'ALTER TABLE point_ledger ADD COLUMN new_score INTEGER'],
    ['teams', 'checkpoint2_reached_at', 'ALTER TABLE teams ADD COLUMN checkpoint2_reached_at TEXT'],
    ['teams', 'checkpoint2_rank', 'ALTER TABLE teams ADD COLUMN checkpoint2_rank INTEGER'],
    ['teams', 'checkpoint2_status', "ALTER TABLE teams ADD COLUMN checkpoint2_status TEXT NOT NULL DEFAULT 'PENDING'"],
    ['teams', 'unlock_set_number', 'ALTER TABLE teams ADD COLUMN unlock_set_number INTEGER NOT NULL DEFAULT 1'],
    ['teams', 'round1_ready', 'ALTER TABLE teams ADD COLUMN round1_ready INTEGER NOT NULL DEFAULT 0'],
    ['teams', 'round1_ready_at', 'ALTER TABLE teams ADD COLUMN round1_ready_at TEXT'],
    ['teams', 'logged_in_at', 'ALTER TABLE teams ADD COLUMN logged_in_at TEXT'],
    ['teams', 'last_activity_at', 'ALTER TABLE teams ADD COLUMN last_activity_at TEXT'],
    ['volunteer_approvals', 'volunteer_name_snapshot', 'ALTER TABLE volunteer_approvals ADD COLUMN volunteer_name_snapshot TEXT'],
    ['volunteer_approvals', 'qr_token_id', 'ALTER TABLE volunteer_approvals ADD COLUMN qr_token_id TEXT'],
    ['checkpoints', 'checkpoint_number', 'ALTER TABLE checkpoints ADD COLUMN checkpoint_number INTEGER NOT NULL DEFAULT 1'],
    ['checkpoints', 'policy_json', 'ALTER TABLE checkpoints ADD COLUMN policy_json TEXT'],
  ];

  for (const [table, col, sql] of safeAlters) {
    if (!hasColumn(table, col)) {
      db.exec(sql);
    }
  }

  // Upgrade unlock_questions table cleanly if missing set_number/hint from earlier schema
  if (!hasColumn('unlock_questions', 'set_number')) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE unlock_questions_new (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        set_number INTEGER NOT NULL DEFAULT 1 CHECK (set_number BETWEEN 1 AND 3),
        question_order INTEGER NOT NULL CHECK (question_order BETWEEN 1 AND 5),
        title TEXT NOT NULL,
        dossier_tag TEXT NOT NULL,
        prompt TEXT NOT NULL,
        hint TEXT,
        accepted_answers_json TEXT NOT NULL,
        normalization_json TEXT NOT NULL,
        code_character TEXT NOT NULL,
        max_retries INTEGER NOT NULL DEFAULT 10,
        UNIQUE (event_id, set_number, question_order)
      );
      INSERT INTO unlock_questions_new (id, event_id, set_number, question_order, title, dossier_tag, prompt, hint, accepted_answers_json, normalization_json, code_character, max_retries)
      SELECT id, event_id, 1, question_order, title, dossier_tag, prompt, NULL, accepted_answers_json, normalization_json, code_character, max_retries FROM unlock_questions;
      DROP TABLE unlock_questions;
      ALTER TABLE unlock_questions_new RENAME TO unlock_questions;
      PRAGMA foreign_keys = ON;
    `);
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_event_leader_email
      ON teams(event_id, LOWER(leader_email)) WHERE leader_email IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_event_pin_hmac
      ON teams(event_id, pin_hmac) WHERE pin_hmac IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_access_code_hmac
      ON staff_users(access_code_hmac) WHERE access_code_hmac IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_events_is_demo ON events(is_demo);
    CREATE INDEX IF NOT EXISTS idx_teams_event_state ON teams(event_id, state);
    CREATE INDEX IF NOT EXISTS idx_teams_event_demo ON teams(event_id, is_demo);
    CREATE INDEX IF NOT EXISTS idx_completions_team ON task_completions(team_id, revoked);
    CREATE INDEX IF NOT EXISTS idx_point_ledger_team ON point_ledger(team_id);
    CREATE INDEX IF NOT EXISTS idx_activity_event_time ON team_activity(event_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_event_time ON audit_logs(event_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_qr_tokens_jti ON qr_verification_tokens(token_jti);
    CREATE INDEX IF NOT EXISTS idx_scan_logs_vol_time ON volunteer_scan_logs(volunteer_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_tab_warn_idem ON team_tab_warnings(team_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_retry_evt_idem ON question_retry_events(team_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_tab_warnings_event_time ON team_tab_warnings(event_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_retry_events_event_time ON question_retry_events(event_id, created_at DESC);
  `);
}

let inTransaction = false;

export function withTransaction<T>(fn: () => T): T {
  if (inTransaction) {
    return fn();
  }
  db.exec('BEGIN IMMEDIATE');
  inTransaction = true;
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    inTransaction = false;
  }
}

export function nextEventTxSeq(eventId: string): number {
  db.prepare('UPDATE events SET tx_counter = tx_counter + 1 WHERE id = ?').run(eventId);
  const row = db.prepare('SELECT tx_counter FROM events WHERE id = ?').get(eventId) as { tx_counter: number };
  return row.tx_counter;
}
