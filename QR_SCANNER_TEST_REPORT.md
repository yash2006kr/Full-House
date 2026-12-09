# FULL HOUSE — Volunteer QR Scanner Test Report (Blaze)

## Architecture (`commands.js` + `Round2Bingo.tsx` + `VolunteerPortal.tsx`)
- **Compact Opaque Tokens:** `action: 'qr'` generates a 16-char base-32 token formatted as `FH1:${shortRun}.${token}` and stores its `SERVER_HMAC_SECRET` HMAC-SHA256 digest in `runs/{runId}/tokens/{hash}` (`allow read, write: if false`). Re-issuing a QR marks the previous token `replaced: true`.
- **Participant Display:** Renders crisp black-on-white SVG (`errorCorrectionLevel: 'Q'`, quiet-zone margin `4`, `min(320px, 76vw)` + fullscreen `min(360px, 88vw)` modal).
- **Volunteer Scanner:** Uses `html5-qrcode` rear camera (`environment`), `facingMode`, torch toggle, `busyScanRef` + `3500ms` per-token duplicate guard, `finally` scanner resume after `1200ms`, and standardized outcomes: `APPROVED`, `ALREADY_APPROVED`, `EXPIRED`, `INVALID`, `UNAUTHORIZED`, `EVENT_RUN_MISMATCH`, `NETWORK_ERROR`.

## Verification Results
- Automated & Emulator (`competition.test.js` + `blaze-e2e.mjs`):
  - Verified station lock (`volF01` scanning `F02` / `volF02` scanning `F01` -> `UNAUTHORIZED` without consuming token).
  - Verified consecutive QR redemptions (`F01`–`F12`) -> `APPROVED` + automatic task completion & poster fragment unlock.
  - Verified immediate re-scan -> `ALREADY_APPROVED`, and Volunteer portal UI login (`Scanner-Only Mode`) in Chromium at `390×844` with zero console/page errors.
- **Pending Manual Test:** Physical two-phone live camera scan rehearsal under event hall lighting once deployed to `full-house-event-2026`.
