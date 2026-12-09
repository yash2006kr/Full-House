# FULL HOUSE — Versioned Event Runs & Atomic Reset

## 1. Root Cause Addressed
In the earlier platform version, resetting or starting an event could leave residual team task completions, Round 1 unlocks, or QR approval tokens visible when a new competition run began.

## 2. Versioned `runId` Architecture
Every competition operates inside an isolated versioned namespace in Cloud Firestore:

- `event/current` holds the authoritative public pointer (`runId`, `shortCode`, `status`, `startedAt`, `pausedAt`, `pausedMs`, `cp1`, `cp2`, `cp2Started`, `awards`, `posterVersion`, `event`).
- All team progress, leases, QR tokens (`FH1:<shortCode>.<16-char>`), attempts, warnings, scans, and audit logs live strictly under `runs/{runId}/...`.
- Both Firestore security rules (`isActiveRun(runId)`) and every Cloud Function command validate `runId === current.runId`.

---

## 3. Separated `prepare` vs `start` Controls

### Action A: `prepare` ("Prepare New Event / Reset All Teams")
- **Safeguard:** Requires explicit `RESET` confirmation phrase in `ConfirmDialog` ([AdminPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/AdminPortal.tsx#L541-L551)) and `confirm: true` matching the current `runId`.
- **Execution ([commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js#L92-L150)):**
  1. Archives any active previous run document (`status: 'ARCHIVED'`, `archivedAt: now`) without deleting historical team records or audit logs.
  2. Generates a new UUID `runId` and 8-character uppercase `shortCode`.
  3. Preserves the 30-team roster (`private/roster`) and creates 30 clean initial workspaces via `blankTeam()` (`stage: 'UNLOCK'`, `solved: []`, `completed: []`, `fragments: []`, `score: 0`, `warnings: 0`, `retries: 0`, `cp1Elapsed: null`, `cp2Elapsed: null`, `board: []`, `boardRevision: 0`).
  4. Resets `standings` projections to 0 across all registered teams and points `event/current` atomically to the new `runId`.
  5. Automatically invalidates all prior leases (`runs/{oldRunId}/leases/...`) and QR tokens (both by `runId` scope and `shortCode` mismatch).
  6. Idempotent on `requestId` (`private/reset/commands/...`).

### Action B: `start` ("Start Event / Round 1")
- Executes only when `run.status === 'PREPARED'`, requires an active 16-tile `posterVersion`, stamps server `startedAt`, sets `status: 'RUNNING'`, and never resets team state when clicked.

---

## 4. Verification Results
- **Unit Test (`firebase-staging/functions/test/competition.test.js`):** Passed `reset archives old run, resets all 30 teams, preserves roster, invalidates old tokens & retries safely`.
- **Full Chromium + Firebase Emulator E2E (`e2e_firebase_suite.mjs`):**
  - Verified Run 1 completion across all 30 seeded teams -> Admin confirms `RESET` -> Run 2 issued with new `runId` (`run2.runId !== run1.runId`).
  - Verified Run 1 archived (`status === 'ARCHIVED'`), old team SDK requests against `run1.runId` rejected, and Team 01 under `run2.runId` reset cleanly (`stage: 'UNLOCK'`, `score: 0`, `solved: []`, `completed: []`).
