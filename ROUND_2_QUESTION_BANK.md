# FULL HOUSE — Round 2 Question Bank Verification (Technical & Fun)

## 1. Security & Integrity Guarantees
- **Server-Only Answer Keys:** Answer arrays reside strictly in [firebase-staging/functions/private/technical.json](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/private/technical.json) inside Cloud Functions (`functions/ignore` & unexposed to `client/`).
- **Sanitized Client Grid (`buildAll25Grid` & `publicTask`):** Only `id`, `title`, `prompt`, `code`, `station`, and `multiline` are projected into team workspaces (`runs/{runId}/teams/{teamId}`) when unlocked; locked `T02`–`T10` tasks conceal prompts until unlocked sequentially.
- **No Arbitrary Code Execution:** Code output questions are string-matched server-side after harmless newline (`\r\n -> \n`), trim, and case normalization.

---

## 2. All 13 Technical Tasks (`T01`–`T13`)

| ID | Category / Title | Unlock Order | Accepted Answers (Server-Side) |
| :--- | :--- | :--- | :--- |
| `T01` | Algebra (`x² + 1/x² = 14`, find `x³ + 1/x³`) | Sequential #1 | `52` |
| `T02` | Probability (2nd die > 1st die) | Sequential #2 | `5/12`, `5 / 12` |
| `T03` | Engineering / Binary Strings (5-bit, no three consecutive 0s) | Sequential #3 | `24` |
| `T04` | Pipes and Cisterns (20m, 30m, -60m) | Sequential #4 | `15 minutes`, `15`, `15 min`, `15 mins` |
| `T05` | Train Aptitude (120m & 180m at 54 & 36 km/h) | Sequential #5 | `12 seconds`, `12`, `12 sec`, `12 secs`, `12 s` |
| `T06` | Mixtures (40L 3:1 -> 3:2) | Sequential #6 | `10 litres`, `10`, `10 liters`, `10 l` |
| `T07` | Number Series (`4, 6, 12, 30, 90, ?`) | Sequential #7 | `315` |
| `T08` | Coding and Decoding (`CLOUD` -> `DNRYI`, find `BRAIN`) | Sequential #8 | `CTDMS` |
| `T09` | Direction and Distance (Priya 11S, 12L, 6L) | Sequential #9 | `13 km, south-east` (+ spacing/case/SE variants) |
| `T10` | Python-to-C Output Prediction 1 (`printf("let's go, end = 'this is fake answer\n")`) | Sequential #10 | `let's go, end = 'this is fake answer` |
| `T11` | Python-to-C Output Prediction 2 (`sum = 10`, loop `+1` × 10) | Open after CP1 | `20` |
| `T12` | Python-to-C Output Prediction 3 (`printf("i\n")` × 4, `multiline: true`) | Open after CP1 | `i\ni\ni\ni` (4 literal `i` lines) |
| `T13` | C Loop Accumulator (`sum = 5`, adds `i = 0..3`) | Open after CP1 | `11` |

---

## 3. All 12 Physical Fun Stations (`F01`–`F12`)
All 12 Fun Tasks unlock simultaneously after **Checkpoint 1 confirmation** and require Volunteer QR verification (`station` matched server-side):
1. `F01`: Rock-Paper-Scissors
2. `F02`: Higher / Lower
3. `F03`: Timer Challenge
4. `F04`: Photobooth / Memory Card Challenge
5. `F05`: Emoji Decode
6. `F06`: Bottle Flip
7. `F07`: Back-to-Back Drawing
8. `F08`: Pitch an Idea
9. `F09`: Tongue Twister
10. `F10`: Vision Board
11. `F11`: Wrong Answers Only
12. `F12`: Word Building

---

## 4. Verification Results
- **Unit Test (`competition.test.js`):** Verified all 13 technical answers (`T01`–`T13`), sequential lock on `T01`–`T10`, and physical approval on `F01`–`F12`.
- **Chromium E2E (`e2e_firebase_suite.mjs`):** Completed `T01`–`T10` sequentially in browser UI, verified Checkpoint 1 hold, then completed `T11`, `T12` (via `<textarea>` multiline input `i\ni\ni\ni`), `T13`, and QR-verified `F01`–`F12` cleanly.
