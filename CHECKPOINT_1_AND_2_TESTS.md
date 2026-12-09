# FULL HOUSE — Checkpoint 1 & Checkpoint 2 Test Report

## 1. Root Cause of Earlier Checkpoint Failures & Data Contract Fix
1. **Stale / Partial Payload Crash (`undefined is not an object (evaluating 'a.event.branding')`):**
   Caused previously when partial Edge/realtime payloads arrived or optional `branding` keys were absent before initialization completed. Replaced in Firebase rebuild by a strict `event/current` public summary synced on every state transition and validated through `normalizePublicEvent()` + `normalizeBrand()` ([normalize.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/normalize.ts)).
2. **Real-Time Propagation & Live Policy Changes:**
   - Every checkpoint confirmation (`confirm`) updates all team documents (`runs/{runId}/teams/{teamId}`), standings projections (`runs/{runId}/standings/{teamId}`), and `event/current` atomically inside one Firestore transaction.
   - `ParticipantPortal`, `AdminPortal`, and `PublicLeaderboard` subscribe via Firestore `onSnapshot` so qualified/eliminated screens and standings transition live without browser reload.
   - During E2E testing, we also identified and fixed an edge case in [commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js#L185-L190) where saving run policy (`incomplete: 'rank-last'`, `tie: 'team-id'`) via `configure` updated `private/config` but not the active run document; `configure` now propagates live policy updates to active `PREPARED`/`RUNNING`/`PAUSED` runs immediately.

---

## 2. Checkpoint 1 Behavior Verified
- Completing `T10` records `cp1At` + `cp1Elapsed` (server time minus paused duration) and places the team into `CP1_WAIT` (`checkpoint1-wait-banner`) while leaving the remaining 15 tasks locked.
- Admin **Checkpoints (1 & 2)** tab supports **Preview CP1 Ranking**, enforces cutoff guards (`blocked: true` when `incomplete === 'hold'` and unfinished teams exist, or on cutoff ties), and applies elimination atomically on **Confirm & Finalize CP1**.
- Qualified teams transition immediately to `OPEN` (`checkpoint1-qualified-banner`, unlocking `T11`–`T13` and `F01`–`F12`); bottom `cp1ElimCount` teams (default `5`) transition to `ELIMINATED` (`participant-eliminated-screen`) while preserving completed tasks, scores, warnings, and collected fragments.

---

## 3. Checkpoint 2 & Independent Per-Team Stop Timers Verified
- Checkpoint 2 never starts automatically — the admin must explicitly click **Start Checkpoint 2** (`action: 'startCP2'`, stamped with server `cp2Started` relative offset).
- Attempting a team's 25th task before `cp2Started` is rejected (`Host must start Checkpoint 2 before final completion`).
- Once Checkpoint 2 starts, completing task 25/25 for Team A:
  - Unlocks the 16th sealed poster tile.
  - Freezes **only** Team A's `cp2Elapsed` (`stage: 'CHECKPOINT_2_COMPLETE'`, `checkpoint2-complete-banner`).
  - Leaves other active teams in `stage: 'OPEN'` with running timers (`cp2Elapsed: null`).
- Admin **Preview CP2 Ranking** sorts fastest-first, allows previewing cutoff (`cp2ElimCount`, default `5`), and **Confirm & Finalize CP2** opens Round 3 (`stage: 'REVEAL'`) only for qualified teams.

---

## 4. Automated & Emulator Test Results

| Test Suite / Check | Scope | Outcome |
| :--- | :--- | :--- |
| `firebase-staging/functions/test/competition.test.js` | Unit tests for CP1 cutoff, `incomplete`/`tie` `hold` blocking, explicit `startCP2`, independent per-team freeze vs running teams, CP2 cutoff | **PASS (5/5 tests, 0 failures)** |
| `e2e_firebase_suite.mjs` (Firebase Emulators + Chromium) | 30 seeded teams: `blocked=true` guard verified under `hold`, policy updated via Admin UI to `rank-last`/`team-id`, CP1 confirmed -> verified live auto-unlock on Team 01 (`F01` AVAILABLE without reload), live auto-elimination on Team 12 (`participant-eliminated-screen` without reload), and Leaderboard update; started CP2 -> Team 01 froze `cp2Elapsed` at `CHECKPOINT_2_COMPLETE` while Team 02 stayed `OPEN`; confirmed CP2 -> entered Round 3 | **PASS** |
| Real-device live network rehearsal | Physical mobile phones on deployed Lovable + live Firebase | **PENDING MANUAL REHEARSAL** |
