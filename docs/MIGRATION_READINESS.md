# Source-to-target migration map

Design for the next implementation brief. The approved target is Firebase Auth, Firestore, Cloud Functions and Cloud Storage, a Lovable-built frontend and GitHub source control. Hosting remains subject to a verified Lovable publishing workflow.

| Current dependency / relationship | Target and transfer boundary |
|---|---|
| @supabase/supabase-js in client, Deno npm import 2.49.4 in Edge, root supabase CLI, migrations/config, lib/api.ts transport and Vercel environment | Replace hosted adapters and runtime configuration in a staging branch. Keep current deployment deployable as rollback. |
| events → event_settings, event_access_codes, stations, tasks, unlock_questions and unlock_question_sets | Separate competition definition, private answer keys and immutable run configuration. Reference an active run ID. Keep solutions behind Functions. |
| teams → team_members, team_sessions, team_presence, team_readiness; staff_users → staff_sessions, volunteer_accounts and volunteer_assignments | Firebase Auth identities and role-scoped membership; Function-controlled single active session lease. Bind station and run to authorization checks. |
| teams/questions/tasks → unlock_attempts, question_attempts, question_retry_events, task_attempts, task_completions | Run/team documents and attempt/completion subcollections. Validate set, prerequisites, phase and duplicate command in a server transaction. |
| stations, teams, tasks → qr_verification_tokens, volunteer_approvals, volunteer_scan_logs, volunteer_scans | One transactional QR command for token consumption, authorized completion and audit. Expose scan outcome to the assigned volunteer. |
| fragments → assigned task, private asset and correct slot; fragment_unlocks and puzzle_placements → team | Versioned Cloud Storage master and 16 derived tiles. Publish validated manifest together; private slot key, per-team entitlement and revisioned permutation. |
| events/teams → checkpoints, point_ledger, event_results, tech_warz_scores | Immutable checkpoint snapshots, run-specific ledgers and server-owned result slots. Review legacy side scores with organizers before importing. |
| event/team administration → feedback_responses, team_tab_warnings, warning_events, audit_logs, recovery_snapshots, team_activity, notifications | Separate private history, operational views and sanitized public event feed. Archive existing runs according to organizer-approved scope. |

## Trusted operations and reads

| Edge entry point | Intended Firebase responsibility |
|---|---|
| auth | Authenticate role, acquire/release exclusive team session, check lease on protected commands and allow same-session restore. |
| participant | Serve authorized workspace, verify answers and QR issuance, manage placement and validate final submission. Atomically award first two distinct correct teams. |
| volunteer | Verify QR, role, assignment, run, expiry and eligibility; atomically apply effects or return prior outcome. |
| admin | Roster, configuration, station assignment, poster publish, explicit timing, checkpoint preview/finalization, archive/start new run, recovery and exports. |
| leaderboard | Read sanitized public projection. Keep private scoring inputs and authoritative timestamps server-side. |

Migration 002 defines public SELECT policies for events, event_settings, event_results, team_presence, team_readiness, checkpoints and ALL-scoped notifications; it also grants read access to public_leaderboard_teams. Migration 003 supplies schema/table grants. Sensitive gameplay tables rely on RLS with service-role access through Edge. The poster-fragments bucket is private. The publication lists the seven policy-bearing tables; useRealtime listens directly to four plus broadcasts. Design Firestore rules around role, run and team, expose minimal public projections, and keep privileged writes inside Functions. Match Storage access to the same entitlement model.

## Implementation order after approval

1. Resolve venue, final content, timing and ranking policy. Freeze rollback revision and identify the actual deployed versions.
2. Provision isolated Firebase staging, rules/emulators, Lovable/GitHub integration and a staging SPA deep-link smoke test.
3. Establish run schema, role projections, Auth and exclusive session transactions. Verify refresh and rejection of a second device.
4. Build server-authoritative Unlock, Bingo and QR completion with idempotency. Add scoped listeners and authoritative reconnect snapshots.
5. Implement CP1 and CP2 with host start/preview/confirm, per-team stop times and retry-safe snapshots. Test both possible final-task paths.
6. Publish canonical tiles, implement one swap board and allocate first and second places transactionally.
7. Rehearse multiple devices, network loss, scanner retries, concurrent finishes and two fresh runs. Cut over one full event only after sign-off; keep the legacy environment available for rollback.
