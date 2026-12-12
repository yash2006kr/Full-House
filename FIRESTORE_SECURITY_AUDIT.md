# FULL HOUSE — Firestore Security Rules Audit (Blaze)

Reviewed [firestore.rules](file:///c:/AWS_stuff/Full_House/firebase-staging/firestore.rules) on branch `feat/firebase-blaze-restored`.

## Security Guarantees
- **Global Default-Deny Writes:** Every collection (`event/current`, `staff/{uid}`, `teamAccounts/{uid}`, `posters/{version}`, `private/{docId}`, `adminAudit/{auditId}`, and all `runs/{runId}/**` subcollections) enforces `allow write: if false;`. Client SDKs cannot directly mutate scores, solved questions, task completions, QR tokens, checkpoints, leases, or podium awards.
- **Individual Team Mapping (`teamAccounts/{uid}`):** `allow get: if isAuthenticated() && (request.auth.uid == uid || isAdmin()); allow list, write: if false;` prevents roster/UID enumeration.
- **Strict Lease Isolation (`runs/{runId}/teams/{teamId}`, `leases/{teamId}`):** Readable only by an Admin or the active lease owner (`lease.uid == request.auth.uid && lease.until > request.time.toMillis()`) within the active `runId`.
- **Opaque Secret Subcollections (`runs/{runId}/private/**`, `tokens/**`, `issued/**`, `commands/**`, `loginLimits/**`, `identities/**`):** Completely blocked (`allow read, write: if false;`). Answer banks, HMAC QR token hashes, and canonical target poster tile mappings never reach participant devices.
- **Volunteer Scope (`runs/{runId}/scans/{scanId}`):** Guarded with `resource != null && 'uid' in resource.data` so volunteers read only their own scan logs from the active run.

## Verification Results
- Verified in Firebase Auth + Firestore Emulator (`demo-fullhouse`): unauthenticated reads, cross-team reads, `private/roster` participant reads, `private/bank` reads, and direct client writes to `event/current` and `teams/team-01.score` all rejected with `permission-denied`.
