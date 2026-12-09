# FULL HOUSE — Versioned Event Runs & Complete Team Reset

## Atomic `prepare` Action (`commands.js`)
- **Separated Lifecycle Controls:**
  - `Prepare New Event / Reset All Teams` (`action: 'prepare'`): Requires `input.confirm === true` + matching current `runId`, uses an Admin SDK transaction idempotency receipt (`private/reset/commands/{hmac(uid+requestId)}`), archives the previous run (`status: 'ARCHIVED'`, `archivedAt: now`), and generates a fresh UUID `runId` + `shortCode`.
  - `Start Event / Round 1` (`action: 'start'`): Transitions `PREPARED -> RUNNING` with server `startedAt: now` only when a 16-tile poster is selected. Never resets team data and rejects repeated starts.
- **Complete 30-Team Reset State:**
  - Preserves `private/roster` (all 30 team identities/emails/sets) while initializing fresh `runs/{runId}/teams/{teamId}` (`stage: 'UNLOCK'`, `solved: []`, `completed: []`, `fragments: []`, `board: []`, `score: 0`, `warnings: 0`, `retries: 0`, `attempts: 0`, `cp1At: null`, `cp2At: null`, `finishedAt: null`, `place: null`) and `runs/{runId}/standings/{teamId}`.
  - Previous run QR tokens (`runs/{oldRunId}/tokens/*`), attempts, and leases belong strictly to the archived `runId`; `ParticipantPortal` detects `publicEvent.runId !== session.runId` and clears stale local sessions.

## Verification Results
- Verified in `competition.test.js` (test #2: Run 1 progress archived, Run 2 reset cleanly for all 30 teams, idempotent replay returns same `runId`, heartbeat against old `runId` rejected with `EVENT_RUN_MISMATCH`) and in Chromium UI (`Admin` clicks Prepare New Event + `RESET` confirmation -> Run #2 active).
