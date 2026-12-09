# FULL HOUSE — QR Generation & Volunteer Scanner Report

## 1. Root Causes Identified & Resolved
1. **Slow / Hard-to-Scan QR Codes:** Previously long JSON/JWT-like QR payloads produced dense QR matrices requiring high camera proximity and sharp lighting. Replaced with a compact **29-character uppercase token**: `FH1:<8-char-runShort>.<16-char-alphanumeric>` (alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, avoiding ambiguous `0/O/1/I`).
2. **Stalled Consecutive Scans on Volunteer Phones:** Scanner lockouts previously left the camera frozen if a previous verification rejected or errored, and failed to pause only during active submission. Replaced with an explicit scan lifecycle in [VolunteerPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/VolunteerPortal.tsx) that pauses `Html5Qrcode` (`active.pause(true)`), keeps a short per-token duplicate cooldown (`4000 ms` ONLY for the identical token string, never locking different QR codes), guarantees state reset in `finally`, and resumes automatically after `1200 ms`.
3. **Cross-Run & Permission Leakage:** Every token is scoped to the current run (`version === run.shortCode || version === runId`) via SHA-256 lookup inside `runs/{runId}/tokens/{hash}` and single-use atomic transaction update (`used: true`). Previous-run QRs return `EVENT_RUN_MISMATCH`.

---

## 2. QR Display & Camera Scanner Implementation
- **Participant QR Card & Fullscreen Modal ([Round2Bingo.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round2Bingo.tsx#L109-L125,L455-L570)):**
  - Generated cleanly on-device from the opaque `res.token` string using `qrcode` `toString({ type: 'svg', errorCorrectionLevel: 'Q', margin: 4, color: { dark: '#000000', light: '#FFFFFF' } })`.
  - Renders crisp lossless vector SVG at `w-[min(320px,76vw)]` inside the task dialog and `w-[min(360px,88vw)]` in **Enlarge QR** fullscreen pure-white mode with visible expiry countdown and one-tap **Refresh QR Code** regeneration.
  - Zero participant PII or credentials appear in the QR payload.
- **Volunteer Scanner ([VolunteerPortal.tsx](file:///c:/AWS_stuff/Full_House/client/src/pages/VolunteerPortal.tsx#L245-L315)):**
  - Strictly scanner-only: zero manual team lookup, zero manual task override.
  - Uses `html5-qrcode` (compatible across Android Chrome & iOS Safari without requiring experimental `BarcodeDetector`).
  - Defaults to `facingMode: 'environment'` (rear camera), waits for video metadata readiness (`playsinline`, `muted`, `loadedmetadata`), enables `focusMode: 'continuous'` and `torch` flashlight toggle where hardware exposes capabilities, stops camera cleanly on route exit/sign-out, and displays recoverable inline camera permission banners without blanking the page.
- **All 7 Standardized Backend Outcomes Implemented:**
  - `APPROVED`
  - `ALREADY_APPROVED`
  - `EXPIRED`
  - `INVALID`
  - `UNAUTHORIZED`
  - `EVENT_RUN_MISMATCH`
  - `NETWORK_ERROR`

---

## 3. What Was Tested vs What Remains
| Verification Layer | Tested Behavior | Result |
| :--- | :--- | :--- |
| Cloud Functions Unit Tests (`competition.test.js`) | `APPROVED`, `ALREADY_APPROVED`, `EXPIRED` (replaced by regenerated QR), `INVALID`, `UNAUTHORIZED` (wrong station volunteer), `EVENT_RUN_MISMATCH`, and post-reset invalidation | **PASS** |
| Local Emulator + Chromium E2E (`e2e_firebase_suite.mjs`) | Generated compact `FH1:...` SVGs in Participant UI across **all 12 Fun Tasks (`F01`–`F12`)** + Team 02 `F02` (13 consecutive approvals in one run without refreshing Volunteer!), inspected `[data-testid="participant-qr-svg"] svg` and **Enlarge QR** modal, tested `ALREADY_APPROVED`, `EVENT_RUN_MISMATCH`, `INVALID`, `UNAUTHORIZED` (station F01 denying F02), and verified Volunteer UI `/volunteer` received live `scans` updates via `onSnapshot` | **PASS** |
| Real Hardware Two-Phone Camera Scan Test | Lighting, distance, autofocus, torch toggle, and scanning speed (`<= 2s`) using physical iPhone Safari + Android Chrome cameras | **PENDING REAL-DEVICE REHEARSAL** |
