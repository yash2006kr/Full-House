# FULL HOUSE — Event Readiness Report (Firebase Blaze Restored)

**Date:** 2026-12-09  
**Git Branch:** `feat/firebase-blaze-restored` (created from `9d74313`; Spark snapshot preserved on `feat/firebase-spark-only` `408363b`)

## 1. Summary of Blaze Restoration & Upgrades
- Restored Firebase Cloud Functions Gen 2 (`asia-south1`), Cloud Storage (`storage.rules`), and Google Cloud Secret Manager (`SERVER_HMAC_SECRET`).
- Kept **Option 1B Individual Team Email/Password Accounts** (`30` `teamAccounts/{uid}` mappings) and removed the common 4-digit PIN / `TEAM_ACCESS_CODE` entirely.
- Added `sessionNonce` Proof-of-Possession on `eventCommand` (`login`, `heartbeat`, `release`, team actions) and `posterImage` so second-device logins using the same team Email/Password UID are rejected atomically while page refreshes restore cleanly.
- Enforced server-side `attempts` tracking and `maxAttempts` / `retryPenalty` deductions in `commands.js`.
- Preserved Round 1 (3 sets), Round 2 (`T01`–`T13` + `F01`–`F12` with `T01`–`T10` sequential lock), Checkpoint 1 & Checkpoint 2 independent timers, Volunteer QR workflow, single 4×4 Round 3 matrix with atomic Winner/Runner-Up awards, and mobile responsiveness (`320px`–`430px`).

## 2. Executed Automated & Emulator Verification
- `npm --prefix firebase-staging/functions test`: **5/5 passed** (`competition.test.js`).
- `npm --prefix client run build`: **Passed** (`tsc -b && vite build`).
- `firebase emulators:exec --only "auth,functions,firestore,storage,hosting" --project demo-fullhouse`:
  - `setup-accounts.mjs`: **Passed** (`14` staff, `30` individual team accounts, `organizer-credentials.csv` gitignored).
  - `blaze-e2e.mjs` Phase 1 (SDK & Security): **Passed** (default-deny Firestore/Storage, Option 1B 2nd-device rejection, R1/R2/CP1/CP2/QR/Winner 1st).
  - `blaze-e2e.mjs` Phase 2 (Headless Chromium on `127.0.0.1:5005`): **Passed** (Admin 6 sidebar panels + Reset + Start, Team 02 login/reload/2nd-device block, R1 retry + unlock + `T01` Cloud Storage fragment, Volunteer portal, `320px/375px/430px` zero horizontal overflow, 0 page/console errors).

## 3. Remaining Live Cloud & Physical Actions
1. Re-authenticate Firebase CLI (`firebase login --reauth`) and confirm Blaze billing is linked to `full-house-event-2026`.
2. Set Secret Manager secret `SERVER_HMAC_SECRET` and deploy `firestore:rules,firestore:indexes,storage,functions` to `full-house-event-2026`.
3. Provision live Auth/roster accounts via `setup-accounts.mjs` and deploy frontend public config to Vercel/Hosting.
4. Conduct live multi-device + two-phone camera QR rehearsal on the deployed staging/production URL.
