# FULL HOUSE — Deployment, Operations & Recovery Guide

## 1. Quick Start (Local / Venue LAN Server)
Requirements: Node.js v22+ (uses built-in `node:sqlite` + WebSockets).

```bash
npm run install:all
npm run build
npm start
```
For development with hot reload (`http://localhost:5173` -> proxies API & WS to `:4000`):
```bash
npm run dev
```

## 2. Application Routes
- `/` — **Participant Portal** (Landing, Intro, Team Sign-In, Round 1 Unlock, Round 2 5×5 Bingo Mayhem, Round 3 Reveal)
- `/admin` — **Administrator & Operations Portal** (also serves the restricted **Station Volunteer** view when signed in as a volunteer)
- `/leaderboard` — **Public Live Leaderboard** (Zero-auth large-display view with fullscreen toggle)

## 3. Initial Staff Accounts
Configurable via environment variables (see `.env.example`):
- **Super Admin**: `superadmin` / `FullHouse@Super2026!`
- **Event Admin**: `admin` / `FullHouse@Admin2026!`
- **Station Volunteers**: `vol_a004`, `vol_sh`, `vol_library`, `vol_sports`, `vol_cafeteria` / `FullHouse@Vol2026!`

Change default passwords immediately via `/admin -> Stations & Staff` or `.env` before going live.

## 4. Team Registration & CSV Import
1. Open `/admin -> Teams & Profiles`.
2. Either create teams individually, click **Generate Random Rehearsal Teams** for dry runs, or paste CSV lines:
   ```csv
   name,teamCode,pin,members
   Team Apex,,,Alice;Bob
   Team Nova,,,Charlie;Dana
   ```
   Leave `teamCode` and `pin` blank to auto-generate cryptographically random credentials. Download/print the credential cards immediately (PINs are stored salted+hashed with `scrypt`).

## 5. Pre-Event Configuration Checklist
1. **Tasks & Dossiers** (`/admin -> Tasks & Dossiers`): Customize the 5 Round 1 dossiers + unlock characters and all 25 Round 2 tasks (`T01–T13`, `F01–F12`).
2. **Poster & Fragments** (`/admin -> Poster & Fragments`): Upload the official Round 3 poster PNG/JPEG. The server splits it into 16 opaque 4×4 PNGs and validates unique task mappings + 1 final sealed fragment.
3. **Settings & Scoring** (`/admin -> Settings & Scoring`): Set total clock, checkpoint cutoff, elimination count, feedback form fields, scoring mode (`OFFICIAL_SRS` vs `POINTS_BASED`), and optional Tech Warz toggle.
4. **Overview** (`/admin -> Overview & Controls`): Confirm all Pre-Launch Validation Checklist items are green, then click **START EVENT**.

## 6. Database & Backups
- Active runtime DB: `server/data/fullhouse.sqlite` (WAL mode, `BEGIN IMMEDIATE` ACID transactions).
- Poster & fragment assets: `server/data/posters/` and `server/data/fragments/`.
- PostgreSQL / Supabase migration DDL is provided at `supabase/migrations/001_initial_schema.sql`.
- **Live Backup**: Copy `server/data/fullhouse.sqlite` (or run `sqlite3 server/data/fullhouse.sqlite ".backup backup.sqlite"`).
- **In-Event Recovery**: Never edit SQLite manually during an event; use `/admin -> Team Recovery Centre` (Levels 1–5 with automatic pre-intervention snapshots and one-click Rollback).
