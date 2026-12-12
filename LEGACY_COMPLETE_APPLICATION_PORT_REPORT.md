# FULL HOUSE — Complete Legacy Application Port Report (`full-house-event` → `Full-House`)

**Reference Repository:** `full-house-event` (`main` @ `6b83fef`, Vercel + Supabase + Node/SQLite)  
**Target Repository:** `Full-House` (`feat/firebase-blaze-restored`, Vercel + Firebase Blaze `full-house-event-2026-8f7b6`)

---

## 1. Root Cause Analysis: Poster Upload & `internal [0]` Toast

1. **Observed Failure:** Uploading a poster in **Poster & Fragments** triggered `"Server operation could not be completed. Please retry or check your connection."` (previously `internal [0]`).
2. **Verified Cloud Log (`firebase functions:log`):**
   `publishposter: The request was not authenticated. Either allow unauthenticated invocations or set the proper Authorization header. Empty Authorization header value.`
3. **Verified Cloud Run IAM Check (`run.googleapis.com/v2`):**
   `claiminitialadmin`, `setupstaging`, `eventcommand`, `posterimage`, `generatedefaultposter`, and `publishposter` all had `allUsers invoker: false` (blocked at Cloud Run's IAM gate before CORS `OPTIONS` preflight could reach the Firebase `onCall` handler), whereas the 3 newly created functions (`getadminbank`, `inspectteam`, `importrosterandprovision`) had `allUsers invoker: true`.
4. **Permanent Fix:**
   - Granted `roles/run.invoker` to `allUsers` on all 6 existing Cloud Run services in `asia-south1`.
   - Added `invoker: 'public'` to `opts` in `firebase-staging/functions/index.js` so all future deploys preserve CORS preflight access while keeping strict `req.auth` + `admin(req)` verification inside every function.
   - Added contextual error mapping (`Poster upload failed: ... [OP-...]`) in `client/src/lib/firebase.ts`.

---

## 2. Feature-by-Feature Migration Matrix

| Feature Area | Old (`main`) Source Files | Original Behaviour | New (`Full-House`) Equivalent | Status | Firebase Blaze Implementation |
| --- | --- | --- | --- | --- | --- |
| **Participant Portal & R1/R2/R3** | `ParticipantPortal.tsx`, `Round1Unlock.tsx`, `Round2Bingo.tsx`, `Round3Reveal.tsx` | Team login, 5 R1 riddles + code unlock, 5×5 Bingo grid, QR modal, single 4×4 R3 matrix, tab-switch warnings | Same components in `client/src/components/participant/` | **Functional** (updated with Hard R1 hints, 6-station route banner, CP2 banners) | Firestore listeners (`runs/{runId}/teams/{id}`) + `eventCommand` callable |
| **Public Leaderboard** | `PublicLeaderboard.tsx` | Live ranked standings, CP1/CP2 badges, Winner & Runner-Up | `PublicLeaderboard.tsx` | **Functional** | Firestore `runs/{runId}/standings` + `event/current` |
| **Volunteer QR Scanner** | `VolunteerPortal.tsx`, `VolunteerWorkspace.tsx` | Rear-camera scanner, torch, compact QR token verification | `VolunteerPortal.tsx` | **Functional** | `eventCommand({ action: 'scan' })` atomic transaction + `scans` log |
| **Live Team Monitor** | `LiveTeamMonitorPanel.tsx` | KPI strip, search, login/presence/readiness/round filters, Sort By, `+5pt` / `Revoke` / `Reinstate` / `Profile` | `LiveTeamMonitorPanel.tsx` | **Functional** | Firestore `roster`, `standings`, `leases` + `eventCommand` |
| **Overview & Controls** | `AdminPortal.tsx` | Prepare/Reset run, Start Round 1, Pause/Resume, Balance Sets, Sync, Stage breakdown | `OverviewControlsPanel` in `AdminExtendedPanels.tsx` | **Functional** | `eventCommand` (`prepare`, `start`, `pause`, `resume`, `rebalanceSets`) |
| **Teams & Export** | `AdminPortal.tsx`, `TeamImportWizard.tsx` | View 30 teams, Excel import/preview, Add/Edit/Delete single & multi-select teams, Export Excel | `RosterPanel` in `FirebaseAdminPanels.tsx` | **Porting Add/Edit/Delete + Multi-Select** | `importRosterAndProvision` + `manageRosterTeam` callables (`getAuth()` + `private/roster`) |
| **Team Recovery** | `AdminRecoveryPanel.tsx` | Inspect full state, Revoke session, Reopen task, Complete task, Adjust score/warnings, Extend time, Repair fragments, Clear puzzle, Reset team/round, Audit trail | `TeamRecoveryPanel` in `AdminExtendedPanels.tsx` | **Porting Round/Team Reset, Warnings, Puzzle Clear, Fragment Repair, Audit diff** | `eventCommand` (`reopenTask`, `adminCompleteTask`, `adjustWarnings`, `resetTeam`, `resetTeamRound`, `clearPuzzle`, `repairFragments`, `adjustScore`, `extendTime`, `revoke`, `reinstate`) |
| **Checkpoints (1 & 2)** | `AdminPortal.tsx` | CP1 & CP2 start, preview, confirm, bottom-5 elimination, top-20 R3 qualification | `CheckpointsPanel` in `FirebaseAdminPanels.tsx` | **Functional** | `eventCommand` (`startCP2`, `preview`, `confirm`) |
| **Tasks & Riddle Sets** | `AdminContentPanels.tsx` | Inspect R1 Sets 1–3, R2 T01–T13, F01–F12 + answers | `TasksAndRiddlesPanel` in `AdminExtendedPanels.tsx` | **Functional** | `getAdminBank` admin-only callable |
| **Poster & 16 Fragments** | `AdminPortal.tsx` | Upload master poster, slice 16 unique PNGs, 15 task links + 16th sealed, preview & select | `PosterManagerPanel` in `FirebaseAdminPanels.tsx` | **Fixed IAM + Error Context** | `publishPoster`, `generateDefaultPoster`, `posterImage` + Cloud Storage |
| **Stations & Staff** | `AdminPortal.tsx` | 6 physical stations (`Library`, `Sports`, `A001`, `SH1`, `A004`, `Cafeteria`), per-team routes | `StationsAndStaffPanel` in `AdminExtendedPanels.tsx` | **Functional** | `getAdminBank` + `updateTeamRoute` |
| **Volunteers & QR Scans** | `VolunteerManagerPanel.tsx` | 7 volunteer accounts, station locks, scan history, revoke approval | `VolunteersAndScansPanel` in `FirebaseAdminPanels.tsx` | **Functional** | `eventCommand` (`staff`, `revokeScan`) |
| **Settings & Scoring** | `AdminPortal.tsx` | Policy, retry limits/penalties, tab warnings, CP1/CP2 cutoffs, tie policy, branding | `PolicyAndAuditPanel` in `FirebaseAdminPanels.tsx` | **Porting `maxAttempts` field** | `eventCommand` (`configure`, `updateBrand`) |
| **Activity & Exports** | `AdminPortal.tsx` | Audit logs, scan logs, awards, `.xlsx` & `.csv` exports | `ActivityAndExportsPanel` in `AdminExtendedPanels.tsx` | **Functional** | Firestore listeners + client `xlsx` export |
