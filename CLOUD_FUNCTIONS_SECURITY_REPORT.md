# FULL HOUSE — Cloud Functions Gen 2 Security Report

Evaluated [index.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/index.js), [commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js), and [model.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/model.js).

## Trusted Backend Authority (`asia-south1`)
- All 6 callable functions run as Gen 2 Cloud Functions (`region: 'asia-south1'`, `maxInstances: 10`), executing inside Admin SDK Firestore transactions so all reads complete before writes.
- **Zero Answer Keys in Client:** `private/bank` (Round 1 sets 1–3 + Round 2 `T01`–`T13` answers) is loaded server-side only; participants receive sanitized `workspace()` payloads without `.answers`.
- **Secret Manager Binding:** `eventCommand` binds `defineSecret('SERVER_HMAC_SECRET')` to compute HMAC-SHA256 digests (`createHmac('sha256', pepper)`) for QR tokens, attempt receipts, and IP/UID rate-limit keys.
- **Role & Session Enforcement:**
  - Admin-only actions (`prepare`, `start`, `pause`, `resume`, `revoke`, `startCP2`, `preview`, `confirm`, `configure`, `updateBrand`, `roster`, `staff`, `selectPoster`, `adjustScore`, `reinstate`, `publishPoster`, `generateDefaultPoster`) require `staff/{uid}.role === 'admin'`.
  - Volunteer scan actions (`scan`) require `staff/{uid}.role === 'volunteer'` or `admin`, plus station-lock checks (`staff.station === '*' || staff.station === token.station`).
  - Participant actions verify non-anonymous Email/Password `uid`, `teamAccounts/{uid}` mapping, active `leases/{teamId}` (`uid`, `until > now`, and `sessionHash === sha256(sessionNonce)`).
- **Retry Limits & Deduplication:** `answer` and `unlock` increment `team.attempts`, enforce configurable `maxAttempts` (default `150`) and `retryPenalty`, prevent duplicate task completion, and enforce `T01`–`T10` sequential locking until Checkpoint 1 confirmation.
- **Atomic Awards:** `submit` checks canonical tile order server-side (`ids.every((id, i) => id === team.board[i])`) and awards 1st Place Winner and 2nd Place Runner-Up atomically inside the `db.runTransaction` block.
