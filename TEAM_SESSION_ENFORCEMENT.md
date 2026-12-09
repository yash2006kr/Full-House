# FULL HOUSE — Individual Team Accounts & Single Active Session Enforcement

## Option 1B Authentication & Session Lease
- **30 Individual Team Accounts:** Provisioned via [setup-accounts.mjs](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/scripts/setup-accounts.mjs) (`team01@dbit.fullhouse`..`team30@dbit.fullhouse` or custom `roster.json`), mapped 1-to-1 in Firestore `teamAccounts/{uid}` (`allow get: if uid == request.auth.uid || isAdmin(); allow list, write: if false`). Shared 4-digit PIN (`TEAM_ACCESS_CODE`) and anonymous participant login are permanently removed.
- **Per-Tab Proof-of-Possession (`sessionNonce`):**
  - On login (`ParticipantPortal.tsx`), the browser signs in with `signInWithEmailAndPassword`, generates a 128-bit `sessionNonce` in `sessionStorage`, and calls `eventCommand({ action: 'login', runId, sessionNonce })`.
  - `commands.js` computes `sessionHash = sha256(sessionNonce)` and checks `leaseAvailable(lease, uid, sessionHash, now)` atomically inside `db.runTransaction`:
    - **Second Device Rejected:** Even with the same team Email/Password (`uid`), a different `sessionNonce` fails `leaseAvailable` -> returns `'Team is already signed in on another device'` and records `login-rejected` in `runs/{runId}/audit`.
    - **Refresh Restored:** Reloading the authorized browser tab retains Firebase Auth (`browserSessionPersistence`) and `sessionNonce` in `sessionStorage`, renewing the lease cleanly.
    - **Logout & Admin Revoke:** Explicit sign-out runs `action: 'release'` (verifying `sessionHash`); Admin Monitor runs `action: 'revoke'` to clear stuck leases.

## Verification Results
- Verified in `competition.test.js` (concurrent `Promise.all` race test, refresh, release, revoke, grace expiry) and in Headless Chromium (`blaze-e2e.mjs`: `Team 02` reload restored Q1; 2nd Chromium context rejected with `"Team is already signed in on another device"`).
