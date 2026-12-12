# FULL HOUSE — Checkpoint 1 & Checkpoint 2 Verification

## Checkpoint Logic & Timing (`model.js` & `commands.js`)
- **Checkpoint 1 (`T01`–`T10` Sequential):**
  - `finishTask()` records authoritative server `cp1At = now` and `cp1Elapsed = elapsed(run, now)` at 10 completed tasks and transitions the team to `CP1_WAIT`.
  - Admin calls `preview` (computes ranking, pending count, cutoff tie detection, and revision hash) before `confirm`, which atomically marks qualified teams `OPEN` (unlocking `T11`–`T13` + `F01`–`F12`) and bottom teams `ELIMINATED`.
- **Checkpoint 2 (Independent Per-Team Timers):**
  - Completing the 25th task is blocked until Admin triggers `startCP2` (`run.cp2Started !== null`).
  - Once started, each team's Checkpoint 2 timer runs independently; completing task #25 freezes **only that team's** `cp2At = now` and `cp2Elapsed = elapsed(run, now) - run.cp2Started` (`CHECKPOINT_2_COMPLETE`), leaving other teams' timers running.
  - Admin `confirm` for Checkpoint 2 transitions qualified teams to `REVEAL` with 16 shuffled canonical poster fragments in a single 4×4 matrix.

## Verification Results
- `competition.test.js` (test #4): Full 30-team simulation verified sequential `T01..T10` lock, Checkpoint 1 elimination (`5` eliminated, `25` qualified), `startCP2`, `team-0` `cp2Elapsed` remaining frozen while `tick(50)` advanced other teams, and tie/incomplete blocking in test #5.
- `blaze-e2e.mjs` (Phase 1): Verified Admin `configure`, `preview`, `confirm` for both CP1 and CP2 via Gen 2 Cloud Functions in Firebase Emulator (`demo-fullhouse`).
