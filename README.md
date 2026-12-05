# Full House — Live Competition Management Platform

A production-ready, real-time, mobile-first competition platform built for **Full House** (Round 1: The Unlock, Round 2: 5×5 Bingo Mayhem with Checkpoint 1 Elimination & Station Volunteer Verification, Round 3: 4×4 Poster Fragment Reveal).

## Panels & Routes
- **`/` — Participant Portal**: Team PIN authentication, 5 investigative dossiers + 5-character unlock code, 5×5 sequential/open Bingo grid with task detail bottom sheets & Team QR badges, Checkpoint Wait & feedback form, and 4×4 drag-and-drop/tap-to-place Reveal workspace.
- **`/admin` — Administrator & Volunteer Operations Portal**:
  - **Station Volunteer Role**: Restricted station-scoped team lookup, physical task verification, and approval history.
  - **Event / Super Admin Role**: 12 live KPIs, pre-launch setup validation checklist, START/PAUSE/RESUME/END/RESET controls, CSV team import & random rehearsal generator, 5-level single-team Recovery Centre with snapshots & audit rollback, Checkpoint ranking preview & idempotent elimination, Task/Dossier/Poster/Station/Scoring editors, optional Tech Warz finale module, and CSV exports.
- **`/leaderboard` — Public Live Leaderboard**: Zero-auth live tournament scoreboard with presentation layout for projectors and card layout for mobile devices.

## Tech Stack
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router, Lucide Icons, `qrcode`.
- **Backend**: Node.js 22+, Express, WebSockets (`ws`), built-in `node:sqlite` (WAL mode + `BEGIN IMMEDIATE` ACID transactions), `jimp` (4×4 poster fragment slicing), `scrypt` salted password/PIN hashing, HMAC-SHA256 tokens.
- **PostgreSQL / Supabase DDL**: See [supabase/migrations/001_initial_schema.sql](supabase/migrations/001_initial_schema.sql).

## Quick Start
```bash
npm run install:all
npm run build
npm start
```
Development mode (Vite + Express hot reload):
```bash
npm run dev
```
Run integration tests:
```bash
npm test
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for architecture, permissions, default credentials, and backup/recovery instructions.
