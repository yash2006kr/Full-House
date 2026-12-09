# FULL HOUSE — Event Readiness & Legacy Parity Report

**Project:** `full-house-event-2026-8f7b6` (Firebase Blaze `asia-south1`)  
**Frontend Hosting:** Vercel (`yash2006kr/Full-House`, branch `feat/firebase-blaze-restored`)  
**Legacy Reference:** `full-house-event` (`main` preserved untouched as rollback)

## Status Legend
- **Implemented:** Code written and verified in TypeScript/Vite build.
- **Unit/Emulator-Tested:** Verified in `competition.test.js` and/or Firebase Emulator Suite.
- **Cloud-Verified:** Deployed to `full-house-event-2026-8f7b6` (`asia-south1`).
- **Physical-Device-Tested:** Pending two-phone live rehearsal on the Vercel URL.

---

## Feature & Acceptance Summary

| Area | Status | Notes |
| --- | --- | --- |
| **11 Admin Sections (`FULL HOUSE OPS — Super Admin`)** | **Implemented & Unit-Tested (Partial Cloud Deploy)** | All 11 sections updated in React/Vite + Cloud Functions (`applyState`, Snapshots + Restore UI, Team Audit Ledger, Stage Distribution fix, Shared Access Code card). Newly added/updated functions (`manageAccessCode`, `teamLogin`, `saveAdminBank`, `manageVolunteer`, updated `eventCommand` & `inspectTeam`) await `firebase login --reauth` + `firebase deploy --only "functions"`. |
| **30-Team Real Roster (`Nexus1`, `Nexus2`)** | **Unit-Tested & Cloud-Seeded (Verify Roster Sync)** | In-app Excel Preview & Provisioning (`importRosterAndProvision`, `manageRosterTeam`) implemented and built; note existing Firestore `private/roster` currently holds 1 row (`FH001`) while active run standings hold 30 rows (`2da031a3...`) — preserved untouched; re-import `.xlsx` via `Teams & Export` if syncing roster. |
| **Round 1 Hard Edition (Sets 1–3)** | **Unit-Tested & Built** | Exact `unlock hard.pdf` wording, hints, superscripts (`2³`, `3²`, `2²`), and unlock codes `FISH9`, `BEAR2`, `KITE5` in `sets.json` + Participant Preview & `+ Add / Delete` editor. |
| **Round 2 Technical (T01–T13)** | **Unit-Tested & Built** | Exact `Team_Quiz_Set_4(1).pdf` + `Python_to_C_Programs(1).pdf` + T13 loop question in `technical.json`. |
| **6 Physical Stations & 12 Activities (F01–F12)** | **Unit-Tested & Built** | `Library` (`F01`, `F02`), `Sports` (`F03`, `F04`), `A001` (`F05`), `SH1` (`F06`, `F07`), `A004` (`F08`–`F10`), `Cafeteria` (`F11`, `F12`) with consecutive per-station locking and balanced per-team routes (`stationOrder`). |
| **Checkpoint 1 & Checkpoint 2** | **Unit-Tested & Cloud-Deployed** | Explicit `Start Checkpoint 2`, per-team frozen CP2 timer on 25/25, `PREVIEW CHECKPOINT 2 RESULTS`, `CONFIRM CHECKPOINT 2 & ELIMINATE BOTTOM 5`, top 20 Round 3 qualification + realtime participant banners. |
| **Official Poster & 16 Fragments** | **Unit-Tested & Cloud-Deployed** | Uses official green/gold/coral AWS Student Builders Group / DBIT poster (`assets/official-poster.jpg`), sliced into 16 unique SHA-256 PNG tiles stored in Cloud Storage; single 4×4 matrix in Round 3 with atomic 1st/2nd awards. |
| **7 Volunteers + Roaming** | **Built (Pending `manageVolunteer` Deploy)** | 1 Roaming (`*`) + 6 Station Volunteers (`Library`, `Sports`, `A001`, `SH1`, `A004`, `Cafeteria`), scanner-only, with admin `revokeScan` and full volunteer Auth CRUD awaiting CLI deploy. |
| **Error Handling & Auth IAM Prereq** | **Implemented & Built (Pending CLI Deploy + IAM)** | Normalized branding boundary (`normalizeBrand`), clean `[OP-...]` error codes, non-secret structured logging. Before live testing `teamLogin`, run `firebase login --reauth`, deploy functions, and grant `roles/iam.serviceAccountTokenCreator` to `520197071283-compute@developer.gserviceaccount.com`. |
| **Physical Two-Phone QR Rehearsal** | **Awaiting Deploy & Physical Test** | Run after `firebase deploy --only "functions"` and IAM `createCustomToken` grant on the deployed Vercel URL (`feat/firebase-blaze-restored`). |
