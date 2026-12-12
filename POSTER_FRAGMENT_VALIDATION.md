# FULL HOUSE — Canonical Poster Fragments & Single 4×4 Matrix Validation

## 1. Root Cause of Fragment Duplication & Round 3 Matrix Issues
1. **Fragment Identity & Cache Collisions:** Previously, poster tile fetches could serve mismatched or unversioned cached image assets or suffer index-keyed React reuse.
2. **Duplicate Puzzle Boards:** The prior Round 3 interface rendered two separate grids (empty target board + source fragment board). Part 10 specifies **strictly one mixed 4×4 matrix** (`16` occupied tiles, swap-in-place).

---

## 2. Canonical 16-Tile Storage & Rendering Guarantees
- **Server-Side Slicing ([firebase-staging/functions/poster.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/poster.js)):**
  - `slicePoster(buffer)` crops one master PNG/JPEG into an exact 4×4 grid (`tile-1-1` through `tile-4-4`).
  - Computes SHA-256 digest per tile and **rejects** any image producing fewer than `16` distinct hashes (e.g., blank or solid-color poster uploads).
  - `createDefaultPosterBuffer()` renders a 4×4 numbered geometric calibration poster via `jimp` when **Generate Canonical Default** is clicked for testing/rehearsal.
- **Locked Storage & Authorized Retrieval:**
  - `storage.rules` denies all direct public bucket reads.
  - Cloud Function `posterImage` serves a tile only if caller is `admin`, OR holds an active run lease whose `team.fragments` array contains that `tileId`.
- **Frontend Cache Isolation ([FragmentImage.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/FragmentImage.tsx)):**
  - Caches base64 PNG URIs strictly by `${version}:${tileId}` (`clearPosterFragmentCache()` flushes cache whenever a new poster version is selected), keyed in JSX by `${idx}:${tileId}` (Round 3) and `${version}:${t.id}` (Admin), with per-tile Retry controls on transient errors.
- **Atomic 16th Fragment & Same Canonical Assets:**
  - `T01`–`T08` + `F01`–`F07` (15 assignable task-linked tiles; configurable before publish in Admin **Poster & 16 Fragments**) plus the **16th sealed tile** automatically unlocked at 25/25 task completion. All teams under a run share one immutable `posterVersion` differing only in per-team initial board shuffle (`shuffled()`).

---

## 3. Single 4×4 Matrix & Atomic Winner / Runner-Up ([Round3Reveal.tsx](file:///c:/AWS_stuff/Full_House/client/src/components/participant/Round3Reveal.tsx))
- Renders **one** 4×4 grid (`[data-testid="round3-single-matrix"]`) containing all 16 mixed tiles.
- Supports desktop pointer drag-swap, mobile touch dragging (`touch-action: none` on matrix cells to prevent scroll interference), and accessible two-tap swapping (`selectedSwapIdx`).
- Persists every swap via optimistic update + server `boardRevision` check (`action: 'board'`).
- Validates solution strictly server-side (`ids.every((id, i) => id === team.board[i])`) in `action: 'submit'` transaction and assigns strictly 1st (`WINNER`) and 2nd (`RUNNER-UP`) without overwriting or fabricating spots.

---

## 4. Verification Results
- **Unit Tests (`competition.test.js`):** Passed `poster slicer produces 16 distinct SHA-256 tiles` + atomic 1st Winner / 2nd Runner-Up / 3rd non-podium finish.
- **Emulator + Chromium E2E (`e2e_firebase_suite.mjs`):**
  - Admin generated canonical default poster -> verified `>= 16` loaded `<img src="data:image/png;base64,...">` elements with `naturalWidth > 0` and 16 distinct PNG data URIs.
  - Round 3 opened with `matrixCount === 1`, `slotCount === 16`, `loadedImgs === 16`, `uniqueImgSrcs === 16`, `0` separate trays.
  - Performed interactive tap-to-swap moves directly on `[data-matrix-slot="i"]` slots in UI -> submitted reconstruction -> Team 01 awarded **1ST PLACE — OFFICIAL WINNER!**, Team 02 awarded **2ND PLACE — RUNNER-UP!**.
