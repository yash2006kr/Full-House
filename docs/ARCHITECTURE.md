# FULL HOUSE — Architecture & Design Specification

## 1. Source-of-Truth Resolution
- **Authoritative Competition Rules**: `Full_House_Website_SRS.pdf`
  - Team lifecycle: `REGISTERED -> UNLOCK_ACTIVE -> BINGO_SEQUENTIAL -> CHECKPOINT_WAIT -> BINGO_OPEN -> REVEAL_ACTIVE -> FINISHED` (plus terminal states `ELIMINATED`, `EXPIRED`).
  - Round 1: 5 numbered investigative questions -> each yields 1 character of a 5-char team unlock code -> all 5 must be solved before code submission unlocks Round 2.
  - Round 2: 5×5 grid of 25 distinct tasks (`T01–T13` technical, `F01–F12` physical/fun). `T01–T10` unlock sequentially. Completing `T10` moves team to `CHECKPOINT_WAIT`, opens configurable feedback form, records checkpoint timestamp. Checkpoint ranking orders finishers by elapsed time, then non-finishers by tech count, earliest last completion, server tx seq, team ID. Admin previews and confirms elimination (default bottom 5, requires >5 teams unless explicit override). Survivors receive remaining 15 tasks (`T11–T13`, `F01–F12`) in any order. Physical tasks require Station Volunteer verification. All 25 tasks mandatory (lines do not win).
  - Round 3: 16 poster fragments (4×4). 15 released via task cells; 16th designated final fragment sealed until all 25 tasks completed. 4×4 board supports drag/drop & tap-to-place/swap/return/clear. First valid server-validated arrangement atomically sets `winner_team_id`.
- **Visual Identity & UX**: `the_last_byte_the_missing_piece.html`
  - Dark cyber-investigation Aurora palette (`#080712`, `#100E1F`, `#17142B`, `#2A2548`, `#F4F2FF`, `#9A95BD`, `#2CFFC6`, `#8B5CF6`, `#FF5C8A`, `#FFC857`), `Inter` + `JetBrains Mono`, glitch/typing intros (skippable & replayable), glass cards, scanline flip cards, evidence board.
- **Optional Modules**:
  - Tech Warz Finale (toggleable in Event Settings; disabled by default).
  - Fragment rotation/mirroring (disabled by default per PDF; toggleable in Event Settings).
  - Scoring Mode: `OFFICIAL_SRS` (time & first-valid puzzle authoritative) vs `POINTS_BASED` (configurable point rules & ledger).

## 2. Route Map
- `/` — **Panel A: Participant Portal** (Landing, Intro, Team Auth, Round 1 Dossiers, Round 2 5×5 Bingo & Checkpoint, Round 3 Reveal 4×4 Board, Result Screens, Optional Tech Warz view).
- `/admin` — **Panel B: Administrator & Operations Portal** (Login; **Station Volunteer** restricted ops workspace when signed in as volunteer; **Event Admin / Super Admin** full operations sidebar: Overview, Live Event Controls, Teams & Profiles, Team Recovery & Control Centre, Checkpoint Management, Task & Content Editor, Poster & Fragment Manager, Stations & Volunteers, Scoring Engine, Tech Warz Finale, Event Settings, Activity Logs & CSV Exports).
- `/leaderboard` — **Panel C: Public Live Leaderboard** (Zero-auth read-only large-display esports leaderboard, podium, filters, live ticker, fullscreen mode, winner celebration).

## 3. Permission Matrix
| Capability | Public Viewer | Participant | Station Volunteer | Event Admin | Super Admin |
|---|---|---|---|---|---|
| View `/leaderboard` | Yes | Yes | Yes | Yes | Yes |
| Read own team state & unlocked tasks | No | Yes | No | Yes | Yes |
| Submit Round 1/2/3 answers | No | Yes (own team, active) | No | No | No |
| Verify physical tasks | No | No | Yes (assigned station + eligible team) | Yes (audited) | Yes (audited) |
| View answer keys / private fragment slots | No | No | No | Yes | Yes |
| Start/Pause/Resume/End event & Finalize checkpoint | No | No | No | Yes | Yes |
| Team Recovery & Point Adjustments | No | No | No | Yes (audited) | Yes (audited) |
| Manage Admin/Volunteer users & Reset event | No | No | No | Limited | Yes |

## 4. Event & Team State Machine
- **Event Status**: `DRAFT -> READY -> RUNNING <-> PAUSED -> ENDED` (checkpoint phase tracked via `checkpointStatus`: `OPEN -> FINALIZED`; winner tracked via `winnerTeamId`).
- **Team Lifecycle**:
  - `REGISTERED` (before event starts or before login/unlock)
  - `UNLOCK_ACTIVE` (event running, Round 1 active)
  - `BINGO_SEQUENTIAL` (Round 1 code solved; T01–T10 sequential)
  - `CHECKPOINT_WAIT` (T10 solved; awaiting checkpoint finalization)
  - `BINGO_OPEN` (Checkpoint survived + T10 done; T11–T13 & F01–F12 open)
  - `REVEAL_ACTIVE` (25/25 tasks completed; 16th fragment unsealed; 4×4 board active)
  - `FINISHED` (Winner or post-winner completion)
  - `ELIMINATED` (Eliminated at checkpoint; read-only)
  - `EXPIRED` (Event timer ended before completion; read-only)

## 5. Five-Level Team Recovery Matrix
1. **Level 1 — Session & Sync**: Inspect heartbeat/online state, restore session, revoke stale/duplicate sessions, force client state re-sync.
2. **Level 2 — Task & Verification**: Unlock/relock individual task, reset task attempt, mark task completed, revoke completion, approve/reject/revoke volunteer verification, reassign station/volunteer, transfer accidental wrong-team approval.
3. **Level 3 — Round & Timer**: Restart current round for 1 team, reopen completed round, advance/revert round state, reinstate mistakenly eliminated team, return to `CHECKPOINT_WAIT`, apply individual time extension (`time_offset_ms`), correct `checkpoint_reached_at`.
4. **Level 4 — Snapshot & Puzzle**: Capture pre-action `recovery_snapshot`, restore team from snapshot, restore/clear puzzle board, repair fragment inventory.
5. **Level 5 — Scoring & Full Team Reset**: Adjust points via immutable `point_ledger`, override qualification with reason, full single-team reset (always saves recoverable snapshot first; never touches other teams).
