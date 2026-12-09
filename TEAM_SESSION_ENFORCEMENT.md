# FULL HOUSE — Single Active Login Per Team Enforcement

## 1. Architecture Summary
Participant sessions enforce **strictly one active login per team per competition run** across devices using Firebase Anonymous Auth, `browserSessionPersistence`, and Firestore transaction leases (`runs/{runId}/leases/{teamId}`).

---

## 2. How Single-Session Locking Works

1. **Tab-Scoped Firebase Persistence ([firebase.ts](file:///c:/AWS_stuff/Full_House/client/src/lib/firebase.ts#L62)):**
   `setPersistence(auth, browserSessionPersistence)` ensures each browser tab maintains its own Firebase Anonymous UID rather than silently sharing session tokens across tabs/devices.
2. **Atomic Server Login Transaction ([commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js#L247-L275)):**
   - Participant enters Team Leader Email and 4-digit shared Common Event Access Code (`TEAM_ACCESS_CODE`).
   - Backend validates email against `private/roster` and compares PIN using SHA-256 + `crypto.timingSafeEqual` (`verifyCode`).
   - Backend reads `runs/{runId}/leases/{teamId}` and checks `leaseAvailable(lease, uid, now)`.
   - If another active UID holds an unexpired lease (`until > now`), the server **rejects** the login with `{ error: 'Team is already signed in on another device' }` and logs `login-rejected` in `runs/{runId}/audit`.
   - Rate-limiting (`runs/{runId}/loginLimits/{ipHash}`) guards against repeated brute-force guesses (`20` failed attempts per 60s window).
3. **Refresh Restoration & Temporary Network Resilience:**
   - `ParticipantPortal.tsx` keeps `{ runId, teamId }` in `sessionStorage` alongside Firebase `browserSessionPersistence` UID.
   - Normal page refresh restores the exact same `uid` and reattaches `onSnapshot` cleanly because `lease.uid === uid`.
   - Periodic `heartbeat` extends `until = now + graceMs` (default `300000 ms` / 5 minutes) to tolerate transient Wi-Fi drops without opening a window for another phone to hijack an active team.
4. **Clean Release & Admin Recovery:**
   - Explicit sign-out triggers `action: 'release'` to free the lease immediately.
   - Organizers can inspect active leases in **Live Team Monitor** (`AdminPortal.tsx`) and click **Revoke Session** (`action: 'revoke'`) if a device dies mid-event, cleanly audited in `adminAudit`.

---

## 3. Verification Results
- **Unit Test (`competition.test.js`):** Passed `single active login per team, concurrent login race, refresh, release, expiry and admin revocation`.
- **Chromium E2E (`e2e_firebase_suite.mjs`):**
  - Team `team01@dbit.test` signed in on Browser Context 1 -> second Browser Context attempting simultaneous login was rejected with `already signed in on another device`.
  - Reloading Browser Context 1 restored Team 01 cleanly into its live Round 1 workspace.
