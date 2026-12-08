# FULL HOUSE — Backend Readiness & Supabase Architecture

## 1. Entity Inventory (PostgreSQL Schema)

All core and supporting competition tables live across [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) and [`supabase/migrations/002_production_entities_rls_realtime.sql`](supabase/migrations/002_production_entities_rls_realtime.sql):

| # | Entity / Table | Purpose |
| --- | --- | --- |
| 1 | `events` | Competition lifecycle (`DRAFT`, `READY`, `RUNNING`, `PAUSED`, `ENDED`), pause accumulator, winner claim, common 4-digit access code hash & AES ciphertext |
| 2 | `event_settings` | Branding, IST countdown (`scheduledStartAt`), timer durations, scoring rules, penalty policy, feedback questions, leaderboard visibility |
| 3 | `staff_users` | Super Admins, Event Admins, and Station Volunteers (`active`, `deleted_at`, `assigned_station_id`, password hash) |
| 4 | `staff_sessions` | Revocable server-tracked staff sessions |
| 5 | `teams` | Participant team roster, unique `leader_email`, current `state`, Round 1 set assignment (`1..3`), warning count, checkpoint ranks |
| 6 | `team_members` | Normalized per-team participant roster records |
| 7 | `team_sessions` | Per-tab isolated team sessions (`revoked`, `last_seen_at`) |
| 8 | `team_readiness` | Pre-start team readiness checks (`ready`, `ready_at`) |
| 9 | `team_presence` | Live heartbeats and online status tracking (`is_online`, `last_heartbeat_at`) |
| 10 | `unlock_question_sets` | Metadata for the 3 balanced Round 1 riddle sets |
| 11 | `unlock_questions` | 5 sequential questions per set revealing the 5-character passcode |
| 12 | `unlock_attempts` / `question_attempts` | Audit trail of all Round 1 & Round 2 answer submissions |
| 13 | `tasks` | 25 Bingo grid cells (`TECHNICAL` & `FUN`, sequential + open phases) |
| 14 | `task_attempts` | Detailed Round 2 attempt history |
| 15 | `task_completions` | Idempotent unique `(team_id, task_id)` completions supporting `revoked` rollback |
| 16 | `stations` | Physical verification stations around the venue |
| 17 | `volunteer_accounts` / `volunteer_assignments` | Volunteer station bindings and rotated access metadata |
| 18 | `qr_verification_tokens` | Single-use HMAC-signed short-lived QR tokens (`token_jti`, `token_hash`, `consumed_at`) |
| 19 | `volunteer_approvals` & `volunteer_scans` / `volunteer_scan_logs` | Immutable scan & manual approval audit history |
| 20 | `fragments`, `fragment_unlocks`, `puzzle_placements` | 16 poster tiles stored privately in Storage and per-team drag/drop placement state |
| 21 | `checkpoints` | Immutable Checkpoint 1 and Checkpoint 2 ranking snapshots |
| 22 | `event_results` | Materialized final scores, rankings, and confirmed winner metadata |
| 23 | `point_ledger` | Append-only signed delta point ledger (solves, bonuses, retries, tab penalties, overrides) |
| 24 | `team_tab_warnings` & `warning_events` | Anti-cheat tab-switch warnings (1–3) with idempotency keys |
| 25 | `question_retry_events` | Retry penalty tracking per question/task |
| 26 | `recovery_snapshots`, `notifications`, `audit_logs`, `team_activity`, `feedback_responses`, `event_access_codes`, `tech_warz_scores` | Disaster recovery snapshots, system notices, admin rollback audit trail, timeline feed, feedback, and access code version history |

Additionally, `public_leaderboard_teams` exposes sanitized non-PII columns without emails or secret hashes.

---

## 2. Supabase Edge Functions Coverage

All functions live under `supabase/functions/` with gateway JWT check disabled in [`supabase/config.jsonc`](supabase/config.jsonc) so functions authenticate custom `x-fh-token` HMAC tokens while still requiring the project's `apikey`:

- **`auth` ([`supabase/functions/auth/index.ts`](supabase/functions/auth/index.ts)):** `/team`, `/admin`, `/volunteer`, `/logout`, `/me`, `/team/heartbeat`.
- **`participant` ([`supabase/functions/participant/index.ts`](supabase/functions/participant/index.ts)):** `/event/public-info`, `/team/state`, `/team/readiness`, `/team/tab-warning`, `/unlock/answer`, `/unlock/code`, `/tasks/:id/qr-token`, `/tasks/:id/answer`, `/fragments/:opaqueId/image`, `/reveal/placements`, `/reveal/submit`, `/feedback`.
- **`volunteer` ([`supabase/functions/volunteer/index.ts`](supabase/functions/volunteer/index.ts)):** `/me`, `/stations`, `/history`, `/teams/search`, `/team/:teamId/eligible`, `/approve`, `/scan`.
- **`admin` ([`supabase/functions/admin/index.ts`](supabase/functions/admin/index.ts) + [`supabase/functions/_shared/adminRecovery.ts`](supabase/functions/_shared/adminRecovery.ts)):** Overview, live monitor, violations feed, 4-digit common access code rotation/decryption, event start/pause/resume/end/reset/confirm-winner, single/structured/bulk team management, generate 30 test teams, checkpoints 1 & 2, settings, CSV exports, poster upload to Storage, and full recovery actions (including `reset-warnings`, `tasks-complete-up-to`, and `all-teams/round-restart`).
- **`leaderboard` ([`supabase/functions/leaderboard/index.ts`](supabase/functions/leaderboard/index.ts)):** Public competition standings, recent QR scans, and activity timeline.

---

## 3. Row-Level Security & Storage Readiness

- **RLS Enabled Everywhere:** `002_production_entities_rls_realtime.sql` enables RLS across all 39 tables.
- **No Unauthenticated Writes:** Zero `INSERT`, `UPDATE`, or `DELETE` policies are granted to `anon` or `authenticated`. All state transitions execute server-side inside Edge Functions using `SUPABASE_SERVICE_ROLE_KEY`.
- **Protected Fragment Storage:** Bucket `poster-fragments` is created as `public = FALSE` (`10 MB` cap, `png`/`jpeg`/`webp` only). Teams can only fetch fragments whose `fragment_unlocks` record exists via `/api/fragments/:opaqueId/image`.

---

## 4. Test Verification Status

- **Verified Automatically Against Local SQLite Engine:** `npm test` ran 4 end-to-end server test suites covering lifecycle, 4-digit access code login, 30-team readiness/WebSockets, all 3 riddle sets, tab-switch elimination + reinstatement, QR single-use enforcement, checkpoints, and CSV exports (`4/4` passing).
- **Pending Remote Execution:** Applying `001` + `002` against a live cloud Supabase database and exercising the 5 deployed Edge Functions requires connecting your remote Supabase project (`SUPABASE_DEPLOYMENT.md`).
