# FULL HOUSE — Firestore & Storage Security Audit

## Disclosure on Authored Rules Status
> **Notice:** [firestore.rules](file:///c:/AWS_stuff/Full_House/firebase-staging/firestore.rules) and [storage.rules](file:///c:/AWS_stuff/Full_House/firebase-staging/storage.rules) are **prototype/staging security rules** designed to implement a strict default-deny, zero-client-write architecture and verified against the live local Firebase Emulator Suite. Review them carefully with an experienced security reviewer (and run Firebase's rules simulator after deployment) before broad public event rollout.

---

## 1. Security Model Overview

All competition mutations execute exclusively inside trusted **Firebase Cloud Functions v2** transactions using the Firebase Admin SDK ([firebase-staging/functions/index.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/index.js) and [commands.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/commands.js)).

### Core Invariants Enforced by `firestore.rules`
1. **Zero Client Writes Everywhere:** Every `match` rule declares `allow write: if false;`. No browser user (participant, volunteer, or even admin) can directly `create`, `update`, or `delete` any document from client SDKs.
2. **Default-Deny Catch-All:** `match /{document=**} { allow read, write: if false; }` at lines 171–174 rejects any path not explicitly permitted.
3. **`exists()` Guards Before `get()`:** Helpers `isAdmin()`, `isVolunteer()`, `isActiveRun()`, and `isLeaseOwner()` always verify `exists(...)` before dereferencing `.data` so non-existent docs evaluate cleanly to `false`.
4. **Role & Run Isolation:**
   - `/event/current`: Public `allow get: if true;` (no list/write). Stores only non-sensitive branding, run status, awards, checkpoint flags, and `posterVersion`.
   - `/private/{docId}` (`roster`, `config`): Admin-only (`allow get: if isAdmin() && docId in ['roster', 'config']`). Contains roster emails and policy. Blocked from participants and volunteers.
   - `/posters/{version}`: Admin-only (`allow read: if isAdmin()`). Keeps canonical 4×4 target slot order completely hidden from participants.
   - `/runs/{runId}/teams/{teamId}`: Readable only by `isAdmin()`, OR an authenticated participant holding a **live unexpired lease** (`isLeaseOwner(runId, teamId)`) on the **active run** (`isActiveRun(runId)`). Participants cannot read other teams' documents.
   - `/runs/{runId}/standings/{teamId}`: Readable on active run for leaderboard/team sync projections; contains no answer keys, emails, tokens, or poster secrets.
   - `/runs/{runId}/scans/{scanId}`: Readable by `isAdmin()`, OR by a verified volunteer whose own UID matches `resource.data.uid` (`isVolunteer() && isActiveRun(runId) && resource.data.uid == request.auth.uid`). Indexed cleanly by `firebase-staging/firestore.indexes.json` (`uid ASC, at DESC`).
   - Sensitive internal subcollections (`private/**`, `tokens/**`, `issued/**`, `commands/**`, `loginLimits/**`, `identities/**`): Explicitly `allow read, write: if false;` from all clients.

### Core Invariant Enforced by `storage.rules`
- `match /{object=**} { allow read, write: if false; }`
- Poster masters and 16 PNG fragments are never exposed via public Cloud Storage URLs. They are served exclusively through the `posterImage` Cloud Function after checking either admin privilege OR active run + valid team lease + unlocked fragment ownership (`t.data()?.fragments?.includes(tile)`).

---

## 2. Live Emulator Security Rules Verification Results

Verified automatically in `e2e_firebase_suite.mjs` against the local Firebase Auth + Firestore Emulator REST API (`http://127.0.0.1:8080/v1/...`):

| Caller Identity | Target Operation | Expected | Observed Status |
| :--- | :--- | :--- | :--- |
| Unauthenticated | `GET event/current` | Allowed | `200 OK` |
| Unauthenticated / Anonymous Participant | `GET private/roster` | Denied | `403 PERMISSION_DENIED` |
| Anonymous Participant | `GET private/config` | Denied | `403 PERMISSION_DENIED` |
| Anonymous Participant (no lease for `team-01`) | `GET runs/{runId}/teams/team-01` | Denied | `403 PERMISSION_DENIED` |
| Anonymous Participant | `PATCH event/current` (client write) | Denied | `403 PERMISSION_DENIED` |
| Volunteer (`volunteer-roam@fullhouse.local`) | `GET private/roster` | Denied | `403 PERMISSION_DENIED` |
| Volunteer | `GET runs/{runId}/teams/team-01` | Denied | `403 PERMISSION_DENIED` |
| Volunteer | `PATCH staff/{volUid}` (privilege escalation) | Denied | `403 PERMISSION_DENIED` |

In addition, Firebase Function unit tests (`test/competition.test.js`) verify role guards on every `adminActions` and `scan` command, invalid/reused QR protection, and `TEAM_ACCESS_CODE` timing-safe comparison (`timingSafeEqual` on SHA-256 digests in [index.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/index.js)).

---

## 3. Remaining Production Hardening Checklist (For Live Cutover)

1. Set a fresh, strong 4-digit `TEAM_ACCESS_CODE` via Firebase Secret Manager before the event (`npx -y firebase-tools@latest functions:secrets:set TEAM_ACCESS_CODE`).
2. Enable **Firebase App Check (reCAPTCHA v3)** and enforce it on Cloud Functions once staging verification passes.
3. Verify zero test/staging staff accounts remain in `staff` before opening the live room.
