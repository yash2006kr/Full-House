# FULL HOUSE — Pre-Event & Live Rehearsal Testing Guide

Run these verification checks after deploying Supabase Edge Functions and Vercel frontend and before distributing the live event link.

---

## 1. Local Automated Verification (Already Executed Before GitHub Push)

```powershell
npm --prefix client ci
npm --prefix server ci
npm ci
npm run build
npm test
```

All 4 server integration test suites (`server/tests/*.test.ts`) verify:
- Event lifecycle (`DRAFT -> READY -> RUNNING -> PAUSED -> ENDED -> RESET`)
- Common 4-digit access code login & participant isolation
- Multi-team Round 1 sequential riddles (all 3 balanced sets)
- Volunteer QR token generation & single-use verification enforcement
- Anti-cheat tab-switch warnings (1–3), point deduction, auto-elimination & reinstatement
- Checkpoint elimination cutoffs, Round 2 complete-up-to & global round restarts, CSV exports

---

## 2. Production Vercel + Supabase Dress Rehearsal (Manual Live Checks)

Perform this multi-window test against your deployed `https://<your-domain>.vercel.app` URL:

### A. Public Countdown & Routing Check
1. Open `/` and `/leaderboard` in separate windows and press `F5` (hard refresh) on every route (`/`, `/leaderboard`, `/admin`, `/volunteer`).
2. Verify institutional logos (`dbit-*`, `aws-sbg-*`) render properly and the browser DevTools Console has zero 404 or CORS errors.
3. Verify the landing page displays the IST scheduled countdown (`10 December 2026, 10:00 AM IST`) without auto-starting the competition.

### B. 30-Team Synthetic Dress Rehearsal (Unified System)
1. Log into `/admin`.
2. Verify **TEAM ACCESS CODE** displays the 4-digit common code (reveal/hide/copy working).
3. Open **Teams & Export** and click **GENERATE 30 TEST TEAMS** (`Team A` .. `Team AD`).
4. Confirm all 30 teams appear immediately in both the Admin Team Roster and `/leaderboard`.
5. Log in as two separate teams (`Team A` and `Team B`) in two browser tabs/incognito windows using their synthetic leader emails and the 4-digit common access code.
6. Confirm simultaneous real-time updates:
   - Team readiness toggles update Admin Live Monitor and Leaderboard immediately.
   - Starting the event in `/admin` transitions active participants cleanly into Round 1 with authoritative server clock synchronization.
   - Switching tabs on a participant window triggers warning 1/3 -> 2/3 -> 3/3 elimination on both the team screen and `/leaderboard`.
   - Clicking **Reset Warnings / Reinstate** in `/admin` immediately clears elimination from both the participant portal and `/leaderboard`.
   - Scanning a physical task QR token as a Volunteer on `/volunteer` completes the task and updates `/leaderboard` in real time.

### C. Clean Pre-Event Reset
1. In **Teams & Export**, select all 30 synthetic test teams (`Team A` .. `Team AD`) using checkboxes and click **DELETE SELECTED TEAMS**.
2. Confirm zero real registered teams were affected and `/leaderboard` reflects only real competition teams.
3. Reset event state to **READY** before admission begins.
