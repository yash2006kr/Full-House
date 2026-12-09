# FULL HOUSE — Project Architecture (Firebase + Lovable Rebuild)

This branch (`feat/lovable-firebase-rebuild`) rebuilds the **FULL HOUSE — Christmas Fest 2026** platform around **Firebase** (`Authentication`, `Cloud Firestore`, `Cloud Functions v2`, `Cloud Storage`) and a React + TypeScript + Vite SPA prepared for **Lovable** publishing or Firebase Hosting.

> **Rollback Preserved:** Branch `main` (`6b83fef`), the legacy Vercel deployment, and the Supabase backend remain untouched until the live Firebase + Lovable deployment passes your full physical rehearsal.

---

## 1. High-Level Topology

```
[ React + TypeScript SPA (client/src) ]  --> Bundled via Vite (Lovable / Firebase Hosting)
   ├── Firebase Auth (browserSessionPersistence for Teams; Email/Password for Staff)
   ├── Cloud Firestore (Read-only real-time onSnapshot listeners)
   └── Firebase Cloud Functions v2 (asia-south1)  <-- Authoritative Backend
          ├── eventCommand (Transactional state machine & ranking)
          ├── claimInitialAdmin (First-time Admin bootstrap)
          ├── generateDefaultPoster (16-tile canonical schematic generator via Jimp)
          ├── publishPoster (Master PNG/JPEG slice + SHA-256 uniqueness check)
          ├── posterImage (Authorized tile streaming & manifest preview)
          └── setupStaging (Config/roster initialization helper)
```

---

## 2. Frontend Architecture (`client/src/`)

| Layer / File | Responsibility |
| :--- | :--- |
| [App.tsx](file:///c:/AWS_stuff/Full_House/client/src/App.tsx) | Route configuration (`/`, `/admin`, `/volunteer`, `/leaderboard`), route navigation diagnostics, and nested `ErrorBoundary` wrappers. |
| [firebase.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/firebase.ts) | Initializes `FirebaseApp`, `browserSessionPersistence` Auth, Firestore, Functions (`asia-south1`), optional App Check (`ReCaptchaV3Provider`), and local Emulator connections when `VITE_USE_FIREBASE_EMULATOR=true`. |
| [useFirestoreEvent.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/useFirestoreEvent.ts) | Real-time `onSnapshot` listener for `event/current` with connectivity tracking (`CONNECTED`, `RECONNECTING`, `OFFLINE`). |
| [normalize.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/normalize.ts) | Strict schema normalization and safe branding defaults (`DEFAULT_BRAND`), preventing undefined `event.branding` runtime errors. |
| [ParticipantPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/ParticipantPortal.tsx) | Public landing showcase, team login modal (`getDoc` fallback + anonymous Auth + lease check), heartbeat lease keeper, tab-switch warning detector, and Round 1–3 workspaces. |
| [Round1Unlock.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round1Unlock.tsx) | Sequential 5-riddle interface with retry lockouts and 5-character Round 2 unlock code entry. |
| [Round2Bingo.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round2Bingo.tsx) | 5×5 task matrix (`T01`–`T13`, `F01`–`F12`), multiline support (`T12`), independent Checkpoint 2 team timer, SVG QR code generator + fullscreen viewer, and 3D fragment unlock modal. |
| [Round3Reveal.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round3Reveal.tsx) | Single 4×4 mixed matrix with pointer drag-swap and tap-swap, optimistic board state backed by server `boardRevision` CAS, and atomic submission. |
| [VolunteerPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/VolunteerPortal.tsx) | Scanner-only `html5-qrcode` rear-camera workflow with autofocus/torch detection, duplicate suppression, and live volunteer scan audit history. |
| [AdminPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/AdminPortal.tsx) | Protected control center with collapsible mobile drawer, run preparation/reset (`RESET` confirmation), Live Team Monitor (`LiveTeamMonitorPanel.tsx`), Checkpoints 1 & 2, Poster validation, Volunteers & Scans, and Policy/Audit panels (`FirebaseAdminPanels.tsx`). |
| [PublicLeaderboard.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/PublicLeaderboard.tsx) | Live event standings, elapsed clock, awards podium (`WINNER` / `RUNNER-UP`), and responsive scoreboard. |

---

## 3. Canonical Event Content (`DEFAULT_BRAND`)

Configured uniformly across backend ([model.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/model.js)) and frontend ([normalize.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/normalize.ts)):

- **Event Name:** `FULL HOUSE`
- **Schedule:** `10 December 2026 | 10:00 AM – 01:00 PM IST`
- **Venue:** `Seminar Hall A-001`
- **Institution:** `DON BOSCO INSTITUTE OF TECHNOLOGY`
- **Department:** `DEPARTMENT OF COMPUTER SCIENCE & ENGINEERING`
- **Host:** `AWS STUDENT BUILDERS GROUP`

---

## 4. Authoritative Backend Structure (`firebase-staging/functions/`)

- **Zero Client Writes:** Firestore rules block 100% of direct client SDK writes (`allow write: if false` everywhere). All mutations happen inside `db.runTransaction(...)` inside Cloud Functions.
- **No Answer Keys on Clients:** Question answers reside strictly in `firebase-staging/functions/private/{sets,technical,physical}.json` and are stripped before publishing `runs/{runId}/teams/{teamId}`.
- **Storage Isolation:** Raw poster images and 16 tile PNGs live in Cloud Storage (`posters/{version}/...`) guarded by `storage.rules` (`allow read, write: if false;`) and streamed through `posterImage` only after verifying admin role or active team fragment entitlement.
