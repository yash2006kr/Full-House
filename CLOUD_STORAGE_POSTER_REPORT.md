# FULL HOUSE — Cloud Storage Poster & Fragment Report

## Cloud Storage Architecture (`storage.rules` + `poster.js` + `index.js`)
- **Default-Deny Storage Rules:** [storage.rules](file:///c:/AWS_stuff/Full_House/firebase-staging/storage.rules) enforces `allow read, write: if false;` across `/{object=**}`. Zero public GCS URLs or static public assets are exposed.
- **Canonical 4×4 Slicing (`poster.js`):**
  - `slicePoster(bytes)` caps oversized uploads to `MAX_POSTER_EDGE = 800` px preserving aspect ratio, crops all 16 regions `(row 0..3, col 0..3)`, rejects any image with duplicate SHA-256 pixel crops, and generates opaque UUID tile IDs (`path: posters/{version}/{tileId}.png`).
  - `publishPoster` and `generateDefaultPoster` (`memory: '1GiB'`, `asia-south1`) upload `master` and all 16 PNG fragments into Cloud Storage and record the mapping in `posters/{version}`.
- **Gated Retrieval (`posterImage`):**
  - **Admins:** Can retrieve `manifest`, `master`, and all 16 individual crops in the Admin Poster & Fragments preview panel.
  - **Participants:** Must match active `event/current.runId`, active `run.posterVersion`, valid active session lease (`uid`, `until > now`, `sessionNonce` hash match), and have earned the requested tile (`team.fragments.includes(tile)` or `team.stage in ['REVEAL', 'FINISHED']`).
  - **Eliminated / Unqualified Teams & Old Runs:** Denied (`permission-denied`) when requesting unrevealed tiles or tiles from archived `runId`s.

## Emulator Verification
- Confirmed `generateDefaultPoster` -> Cloud Storage Emulator stores 16 unique PNGs + `master`; `posterImage` serves earned tiles after `T01` and rejects unearned tiles before completion (`blaze-e2e.mjs` + `competition.test.js`).
