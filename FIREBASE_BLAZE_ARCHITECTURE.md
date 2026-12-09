# FULL HOUSE — Firebase Blaze Architecture

## Active Branch & Commit Heritage
- **Active Branch:** `feat/firebase-blaze-restored` (created cleanly from `9d74313` / `feat/lovable-firebase-rebuild`).
- **Preserved Reference Branches:** `feat/firebase-spark-only` (`408363b`), `feat/lovable-firebase-rebuild` (`9d74313`), `fix/event-readiness`, and `main`.

## Authoritative Architecture (Firebase Blaze)
- **Frontend:** TypeScript React SPA in `client/src` deployed via Vercel or Firebase Hosting (`client/dist`), keeping `BrowserRouter` routes `/`, `/admin`, `/admin/dashboard`, `/volunteer`, and `/leaderboard`.
- **Authentication:** Firebase Authentication (`Email/Password` for Administrators, Volunteers, and all **30 Individual Team Accounts** mapped 1-to-1 via `teamAccounts/{uid}` — zero anonymous shared-PIN login and zero `TEAM_ACCESS_CODE`).
- **Database & Realtime:** Cloud Firestore (`event/current`, `staff/{uid}`, `teamAccounts/{uid}`, `posters/{version}`, `private/*`, and versioned `runs/{runId}/**`) with default-deny client write rules (`allow write: if false`).
- **Trusted Backend Logic:** Firebase Cloud Functions 2nd Generation (`region: 'asia-south1'`, `maxInstances: 10`) using `firebase-admin` SDK transactions in [index.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/index.js) and [commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js):
  - `eventCommand` (authenticated, `SERVER_HMAC_SECRET` Secret Manager binding)
  - `publishPoster` (`1GiB`, admin-only 4×4 slicing & Cloud Storage upload)
  - `generateDefaultPoster` (`1GiB`, admin-only canonical 4×4 generator)
  - `posterImage` (admin/lease-gated Storage tile fetcher)
  - `claimInitialAdmin` & `setupStaging`
- **Secret Management:** Google Cloud Secret Manager via `defineSecret('SERVER_HMAC_SECRET')` in `eventCommand` (used for HMAC-SHA256 digests of QR verification tokens, attempt IDs, and login rate-limit buckets).
- **Protected Image Storage:** Firebase Cloud Storage (`posters/{version}/master` and `posters/{version}/{tileId}.png`) locked by `storage.rules` (`allow read, write: if false`) so only Cloud Functions Admin SDK accesses and serves fragments.
