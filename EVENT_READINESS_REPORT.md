# FULL HOUSE — Final Event Readiness Report

**Branch:** `feat/lovable-firebase-rebuild` (created from `main` @ `6b83fef`; legacy Vercel + Supabase production on `main` untouched as rollback)  
**Target Stack:** React + TypeScript + Vite SPA (Lovable) + Firebase (`Auth`, `Cloud Firestore`, `Cloud Functions v2 (asia-south1)`, `Cloud Storage`)

---

## 1. Summary of Migration & Fixes Implemented

| Requirement | Implementation Summary | Primary Files |
| :--- | :--- | :--- |
| **Part 1 — Supabase Removal & Firebase Architecture** | Uninstalled `@supabase/supabase-js`, deleted legacy `supabase.ts`/`api.ts`/`useRealtime.ts` and old Supabase admin components; wired `firebase` Web SDK (`browserSessionPersistence`, Firestore `onSnapshot`, callable Functions, optional App Check) | [firebase.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/firebase.ts), [useFirestoreEvent.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/useFirestoreEvent.ts), [normalize.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/normalize.ts) |
| **Part 2 — Atomic Reset & Versioned Runs** | Versioned `runs/{runId}` architecture; separated `prepare` (`RESET` phrase confirmation, archives prior run, resets all 30 teams cleanly while keeping roster) from `start` | [commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js), [model.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/model.js), [AdminPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/AdminPortal.tsx) |
| **Part 3 — One Active Login Per Team** | Atomic transaction lease (`runs/{runId}/leases/{teamId}`), tab-scoped `browserSessionPersistence`, `heartbeat` extension, clean `release`, Admin `revoke`, rate-limiting | [commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js), [ParticipantPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/ParticipantPortal.tsx) |
| **Part 4 & 5 — Round 1 & New 13-Task Round 2 Bank** | Kept 3×5 Round 1 sets (`FISH9`, `BEAR2`, `KITE5`); replaced Round 2 technical bank with exact 13 questions (`T01`–`T13`, including `T10`–`T13` C programs & multiline `T12` `i\ni\ni\ni`) + all 12 Fun Stations (`F01`–`F12`) | [technical.json](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/private/technical.json), [physical.json](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/private/physical.json), [Round2Bingo.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round2Bingo.tsx) |
| **Part 6 & 7 — Checkpoint 1 & Checkpoint 2** | Realtime `onSnapshot` propagation without refresh, `normalizePublicEvent` fix eliminating `event.branding` crash, explicit `startCP2`, independent per-team stop timer at 25/25 completion, live `configure` policy propagation | [commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js), [FirebaseAdminPanels.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/admin/FirebaseAdminPanels.tsx) |
| **Part 8 — QR Code & Volunteer Scanner Fix** | Compact 29-char `FH1:<runShort>.<token>`, black-on-white SVG (`Q`, margin 4), Enlarge QR modal, scanner-only rear-camera `html5-qrcode` with per-token duplicate cooldown & `finally` unlock, all 7 outcomes | [Round2Bingo.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round2Bingo.tsx), [VolunteerPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/VolunteerPortal.tsx) |
| **Part 9, 10 & 11 — Posters, Single 4×4 Matrix & Podium** | SHA-256 verified 16-tile slicing (`poster.js`), single 4×4 mixed matrix (`Round3Reveal.tsx`, zero second grid/tray), drag-swap + tap-swap + CAS `boardRevision`, atomic 1st Winner & 2nd Runner-Up | [poster.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/poster.js), [Round3Reveal.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round3Reveal.tsx) |
| **Part 12, 13, 14 & 15 — Sync, Admin Sort-By, Branding, Mobile** | Consistent workspace validation, fixed Sort-By toolbar alignment, updated copy (`10 December 2026 \| 10:00 AM – 01:00 PM IST`, `Seminar Hall A-001`, `DEPARTMENT OF COMPUTER SCIENCE & ENGINEERING`, `AWS STUDENT BUILDERS GROUP`), responsive `320px–430px` | [LiveTeamMonitorPanel.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/admin/LiveTeamMonitorPanel.tsx), [ParticipantPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/ParticipantPortal.tsx) |
| **Part 16 — Firestore & Storage Rules** | Strict default-deny rules blocking all client writes and cross-team/private reads; prototype ruleset verified against Firestore Emulator REST API | [firestore.rules](file:///c:/AWS_stuff/Full_House/firebase-staging/firestore.rules), [storage.rules](file:///c:/AWS_stuff/Full_House/firebase-staging/storage.rules) |

---

## 2. Verification Summary (Observed Test Results)

1. **Cloud Functions Unit Tests (`npm --prefix firebase-staging/functions test`):**
   - **PASS (5/5 tests, 0 failures, ~1.45s):**
     - Poster slicer 16 distinct SHA-256 tiles (`competition.test.js`)
     - Run reset archives old run, resets 30 teams, preserves roster, invalidates old tokens & retries safely
     - Single active login per team, concurrent rejection, refresh lease match, release, expiry & admin revocation
     - Full 30-team competition flow (`T01`–`T13`, CP1, independent CP2 timers, QR outcomes, 16th tile, 1st Winner & 2nd Runner-Up)
     - Checkpoint `hold` tie/incomplete blocking guards
2. **Client TypeScript & Vite Production Build (`npm --prefix client run build`):**
   - **PASS (`tsc -b && vite build` exited 0, 1721 modules compiled, clean non-emulator bundle).**
3. **Live Local Firebase Emulator + Headless Chromium E2E + Firestore Rules Suite (`e2e_firebase_suite.mjs` against Auth, Firestore, Functions, Storage & Hosting Emulators):**
   - **PASS (all assertions green, 0 `pageerror`s):**
     - Seeded Auth staff + 30-team roster (`team-01`..`team-30`).
     - Admin login, 16 unique base64 poster tiles generated & rendered, all 6 admin sidebar views & aligned Sort-By toolbar verified, branding content (`Seminar Hall A-001`, single date, no `AI & ML` / `SH001` / `In association with`) verified.
     - Single-login rejection across concurrent contexts + refresh persistence verified.
     - Firestore Security Rules verified (`403` on unauthorized team/roster/config/client write; `200` on public `event/current`).
     - Round 1 retry + 5-question unlock -> `T01`–`T10` sequential -> `hold` blocked check -> policy update to `rank-last`/`team-id` -> CP1 confirm -> **live auto-unlock on Team 01, live auto-elimination on Team 12, and live Leaderboard update without page reload**.
     - Open tasks `T11`, multiline `T12`, `T13` + 13 consecutive QR scans (`F01`–`F12` on Team 01 + `F02` on Team 02) + error codes (`ALREADY_APPROVED`, `EVENT_RUN_MISMATCH`, `INVALID`, `UNAUTHORIZED`).
     - Explicit `startCP2` -> Team 01 froze CP2 timer at `CHECKPOINT_2_COMPLETE` while Team 02 remained `OPEN` -> CP2 confirm -> Single 4×4 matrix (`1` board, `16` unique tiles) -> UI tap-swaps + submit -> **1st Winner (Team 01)** & **2nd Runner-Up (Team 02)** -> `RESET` archived Run 1 & reset all 30 teams cleanly on Run 2.
4. **Responsive Sweep (`mobile_sweep.mjs`):**
   - **PASS** at `320px`, `360px`, `375px`, `390px`, `414px`, `430px` across `/`, `/leaderboard`, `/volunteer`, and `/admin` (`0` horizontal overflows, `0` `pageerror`s).

---

## 3. Manual Deployment & Real-Device Checklist (Remaining Before Event)

> **Honest Status:** Remote Firebase resources and Lovable hosting have **NOT** been deployed automatically from this workspace. Complete Steps A–E below before cutting over from the legacy Vercel/Supabase rollback:

- [ ] **Create Firebase project** (`Blaze` plan, Auth `Email/Password` + `Anonymous`, Firestore `asia-south1`, Storage) per [FIREBASE_SETUP_GUIDE.md](file:///c:/AWS_stuff/Full_House/FIREBASE_SETUP_GUIDE.md).
- [ ] **Set `TEAM_ACCESS_CODE`** in Firebase Secret Manager (`npx -y firebase-tools@latest functions:secrets:set TEAM_ACCESS_CODE`).
- [ ] **Deploy Firebase backend** (`npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes,storage,functions`) and seed Admin + Volunteer staff via [FIREBASE_DEPLOYMENT_GUIDE.md](file:///c:/AWS_stuff/Full_House/FIREBASE_DEPLOYMENT_GUIDE.md).
- [ ] **Connect & Publish frontend on Lovable** with public `VITE_FIREBASE_*` keys and add Lovable domain to Firebase Auth Authorized Domains per [LOVABLE_PUBLISH_GUIDE.md](file:///c:/AWS_stuff/Full_House/LOVABLE_PUBLISH_GUIDE.md).
- [ ] **Import official 30-team roster & upload real mystery poster** in `/admin`, confirm all 16 tiles look distinct.
- [ ] **Conduct two-phone physical rehearsal** (iPhone Safari + Android Chrome) covering camera QR scanning (`<= 2s`), touch puzzle dragging, Checkpoint 1 & 2 auto-updates, single-login lock, and a clean pre-event `Prepare New Event / Reset All Teams`.
