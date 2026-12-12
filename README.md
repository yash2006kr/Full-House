# FULL HOUSE — Interactive Competition & Event Platform

**FULL HOUSE** is a live multi-round technical & campus competition platform built for **Carnival 2026** at **Don Bosco Institute of Technology** (**Department of Computer Science & Engineering**, hosted by **AWS Student Builders Group** — Venue: **Seminar Hall A-001**).

## Live Deployment & Portals

- **Deployed Web App (Vercel):** https://full-house-gamma.vercel.app/
- **Production Git Branch:** `feat/firebase-blaze-restored`
- **Firebase Blaze Project:** `full-house-event-2026-8f7b6` (`asia-south1`)

| Portal | Route | Live URL |
|---|---|---|
| **Participant Portal** | `/` | https://full-house-gamma.vercel.app/ |
| **Administrator Ops Console** | `/admin` (or `/admin/dashboard`) | https://full-house-gamma.vercel.app/admin |
| **Station Volunteer QR Scanner** | `/volunteer` (or `/volunteer/scanner`) | https://full-house-gamma.vercel.app/volunteer |
| **Live Standings / Leaderboard** | `/leaderboard` | https://full-house-gamma.vercel.app/leaderboard |

*(Note: Public visibility of `/leaderboard` can be toggled anytime from **Admin → Settings & Scoring → Show Public Live Standings**.)*

---

## Architecture Overview

- **Frontend ([`client/`](client/)):** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + React Router DOM v7 (`BrowserRouter`), deployed on **Vercel** ([`vercel.json`](vercel.json)) with SPA rewrites and immutable asset caching.
- **Production Backend ([`firebase-staging/`](firebase-staging/)):** Firebase Blaze (`full-house-event-2026-8f7b6`, `asia-south1`) powering:
  - **Firebase Authentication:** Staff Email/Password (`admin` & station `volunteer` accounts) plus server-issued custom tokens for participants via `teamLogin`.
  - **14 Cloud Functions (2nd Gen, Node.js 22)** in [`firebase-staging/functions/index.js`](firebase-staging/functions/index.js):
    `eventCommand`, `teamLogin`, `manageAccessCode`, `publishPoster`, `generateDefaultPoster`, `posterImage`, `getAdminBank`, `saveAdminBank`, `inspectTeam`, `importRosterAndProvision`, `manageRosterTeam`, `manageVolunteer`, `claimInitialAdmin`, and `setupStaging`.
  - **Cloud Firestore:** Real-time subscriptions (`event/current`, `runs/{runId}/teams/{teamId}`, `runs/{runId}/standings`, `audit`, `scans`, `warnings`), atomic transactions, and strict security rules ([`firebase-staging/firestore.rules`](firebase-staging/firestore.rules)).
  - **Cloud Storage & Secret Manager:** Private storage for the canonical Round 3 master poster and its 16 SHA-256 verified PNG slices ([`firebase-staging/storage.rules`](firebase-staging/storage.rules)), with `SERVER_HMAC_SECRET` managed via Secret Manager.
- **Local / Historical Reference Backends ([`server/`](server/) & `supabase/`):**
  - `server/` contains the standalone Express 4 + SQLite (`node:sqlite`) + WebSocket server used for local regression tests (`npm test`).
  - `supabase/` is preserved untouched as a rollback reference per [`AGENTS.md`](AGENTS.md).

---

## Key Competition & Platform Features

- **Versioned Event Runs & Full Atomic Reset:** Preparing a new event run archives previous runs under unique `runId`s while preserving the registered 30-team roster, resets all rounds/tasks/scores/timers/QR tokens cleanly, and keeps Round 1 questions redacted inside an **Event Waiting Lobby** until the administrator launches the event.
- **Single Shared Event Access Code + Strict Single-Device Lease:** Teams sign in using **Team Leader's Email** + an organizer-controlled **Event Access Code** verified server-side with rate limiting (`teamLogin`). Each team holds a single active device lease with heartbeat renewal, page-refresh restoration, duplicate-device rejection, and admin session revocation.
- **Three-Round Competition Workflow:**
  1. **Round 1 (`UNLOCK`):** Balanced riddle sets (`1`–`3`), sequential 5-question progression, server-side answer verification, and 5-character code unlock.
  2. **Round 2 (`BINGO MAYHEM` — 5×5 Grid):**
     - **Phase 1 (Pre-Checkpoint 1):** Sequential technical & code-output tasks **`T01`–`T13`** with server-side normalized answer validation.
     - **Checkpoint 1:** Ranks active teams by `cp1Elapsed` and pending progress (tasks completed, score, Round 1 clues solved) matching Leaderboard order, with inline cutoff overrides.
     - **Phase 2 (`OPEN`):** Qualifying unlocks all **12 QR-verified physical station fun tasks (`F01`–`F12`)** at once across campus stations (`Library`, `Sports`, `A001`, `SH1`, `A004`, `Cafeteria`) using short HMAC-signed QR tokens (`FH1:...`).
     - **Checkpoint 2:** Reached after completing all **25/25** tasks, freezing per-team elapsed time and unlocking the sealed 16th poster fragment ahead of Round 3 selection.
  3. **Round 3 (`THE REVEAL`):** Single in-place 4×4 fragment matrix supporting fast drag-or-tap swaps with coalesced local-first sync and atomic **1st Winner / 2nd Runner-Up** award assignment.
- **11-Section Administrator Console:** Live Team Monitor, Overview & Controls (Start/Pause/Resume/End, Shared Access Code Controls, Pre-Launch Checklist), Teams & Export (`.xlsx`/CSV import & export), Team Recovery (snapshots, task overrides, score/time/warning adjustments, single-team & global round restarts synced live to participant browsers), Checkpoints (1 & 2), Tasks & Riddle Sets editor, Poster & 16-Fragment Validator, Stations & Staff, Volunteers & QR Scans, Settings & Scoring, and Activity & Exports.
- **Anti-Cheating & Fault Tolerance:** Tab-switch detection (`visibilitychange`) with configurable point deductions and automatic elimination limits, route/section React Error Boundaries, and connectivity state banners.

---

## Build, Verification & Deployment

### 1. Run Tests & Production Build

```powershell
# Firebase Cloud Functions unit tests (7 tests)
npm --prefix firebase-staging/functions test

# Frontend TypeScript check & production bundle (client/dist)
npm --prefix client run build

# Legacy local server integration suite (5 tests)
npm test
```

### 2. Local Client Development

```powershell
npm --prefix client ci
npm --prefix client run dev
```

### 3. Deploy Backend (Firebase Blaze)

```powershell
cd firebase-staging
firebase use full-house-event-2026-8f7b6
firebase deploy --only functions,firestore,storage
```

### 4. Deploy Frontend (Vercel)

Connect `yash2006kr/Full-House` (branch `feat/firebase-blaze-restored`, configured via [`vercel.json`](vercel.json)) and configure public Firebase Web SDK environment variables (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_REGION=asia-south1`). Server secrets (`SERVER_HMAC_SECRET`) and service-account credentials remain strictly on Firebase Cloud Functions / Google Cloud Secret Manager.

---

## Documentation Index

- [`AGENTS.md`](AGENTS.md) — Contributor rules, palette/layout guidelines, and backend boundaries
- [`docs/EVENT_RULES_AND_WORKFLOWS.md`](docs/EVENT_RULES_AND_WORKFLOWS.md) — Detailed competition lifecycle, checkpoints, and workflows
- [`FIREBASE_BLAZE_ARCHITECTURE.md`](FIREBASE_BLAZE_ARCHITECTURE.md) — Firebase Blaze services, schema, and security boundaries
- [`FIREBASE_DEPLOYMENT_GUIDE.md`](FIREBASE_DEPLOYMENT_GUIDE.md) — Cloud Functions, Firestore, Storage, and Secret Manager setup
- [`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) — Vercel build configuration and environment variables
- [`docs/DEVELOPMENT_SETUP.md`](docs/DEVELOPMENT_SETUP.md) — Local environment prerequisites and test commands
