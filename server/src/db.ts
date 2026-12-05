import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export const db = new DatabaseSync(config.dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'READY', 'RUNNING', 'PAUSED', 'ENDED')),
      checkpoint_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (checkpoint_status IN ('OPEN', 'FINALIZED')),
      started_at TEXT,
      paused_at TEXT,
      total_paused_ms INTEGER NOT NULL DEFAULT 0,
      ended_at TEXT,
      checkpoint_deadline_at TEXT,
      winner_team_id TEXT,
      won_at TEXT,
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
      assigned_station_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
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
      pin_hash TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (state IN (
        'REGISTERED', 'UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT',
        'BINGO_OPEN', 'REVEAL_ACTIVE', 'FINISHED', 'ELIMINATED', 'EXPIRED'
      )),
      members_json TEXT NOT NULL DEFAULT '[]',
      unlock_started_at TEXT,
      unlock_completed_at TEXT,
      checkpoint_reached_at TEXT,
      checkpoint_tx_seq INTEGER,
      checkpoint_rank INTEGER,
      qualification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (qualification_status IN ('PENDING', 'QUALIFIED', 'ELIMINATED')),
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
      question_order INTEGER NOT NULL CHECK (question_order BETWEEN 1 AND 5),
      title TEXT NOT NULL,
      dossier_tag TEXT NOT NULL,
      prompt TEXT NOT NULL,
      accepted_answers_json TEXT NOT NULL,
      normalization_json TEXT NOT NULL,
      code_character TEXT NOT NULL,
      max_retries INTEGER NOT NULL DEFAULT 10,
      UNIQUE (event_id, question_order)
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

    CREATE TABLE IF NOT EXISTS volunteer_approvals (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      station_id TEXT REFERENCES stations(id) ON DELETE SET NULL,
      volunteer_id TEXT NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
      decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'REVOKED')),
      notes TEXT,
      idempotency_key TEXT,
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
      finalized_by TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      elimination_count INTEGER NOT NULL,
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
      reference_id TEXT,
      notes TEXT,
      actor_id TEXT REFERENCES staff_users(id) ON DELETE SET NULL,
      reversed_entry_id TEXT REFERENCES point_ledger(id) ON DELETE SET NULL,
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

    CREATE INDEX IF NOT EXISTS idx_teams_event_state ON teams(event_id, state);
    CREATE INDEX IF NOT EXISTS idx_completions_team ON task_completions(team_id, revoked);
    CREATE INDEX IF NOT EXISTS idx_point_ledger_team ON point_ledger(team_id);
    CREATE INDEX IF NOT EXISTS idx_activity_event_time ON team_activity(event_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_event_time ON audit_logs(event_id, created_at DESC);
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
      // ignore rollback errors if already rolled back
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
