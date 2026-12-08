# FULL HOUSE — Interactive Competition & Event Platform

**FULL HOUSE** is a multi-round technical & campus competition platform featuring a 5×5 Bingo grid, Round 1 sequential riddle unlock sets, QR-verified physical volunteer stations, real-time leaderboard synchronization, anti-cheating enforcement, and a 16-fragment interactive poster reveal.

## Architecture Overview

- **Frontend (`client/`):** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + React Router DOM v7 (`BrowserRouter`). Configured for static SPA hosting on **Vercel** ([`vercel.json`](vercel.json)).
- **Production Backend (`supabase/`):** Supabase PostgreSQL schema & RLS migrations, private `poster-fragments` Storage bucket, Supabase Realtime (`broadcast` + `postgres_changes`), and five Deno/TypeScript Edge Functions (`auth`, `participant`, `volunteer`, `admin`, `leaderboard`).
- **Local Development / Standalone Backend (`server/`):** Express 4 + Node SQLite (`node:sqlite`) + WebSocket (`ws`) server supporting rapid offline/local testing and integration test execution.

When `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are configured, the client automatically communicates with Supabase Edge Functions and Supabase Realtime. When omitted, it connects seamlessly to the local Node.js backend via `/api` and `/ws`.

## Key Features

- **Unified Single-Event System:** One live team roster, one public leaderboard, and one unified administrator dashboard supporting CSV/Excel roster imports and optional 30 synthetic test team generation/bulk deletion.
- **Common 4-Digit Event Access Code:** All teams authenticate exclusively with **Team Leader Email** + a single admin-controlled 4-digit access code stored encrypted/hashed server-side.
- **Authoritative Dual-Timer System:** Public scheduled countdown (`Asia/Kolkata`) on the landing page alongside server-synchronized elapsed/remaining competition clocks with pause/resume compensation.
- **Three-Stage Competition Flow:** Round 1 Riddle Sets (1–3 balanced), Round 2 5×5 Bingo Grid (sequential + open tasks + single-use HMAC QR volunteer approvals), Checkpoint 1 & 2 cutoffs, and Round 3 16-tile Poster Reveal.
- **Anti-Cheating & Recovery:** Idempotent tab-switch detection (`visibilitychange` with 3-warning limit), retry penalties, team warning resets/reinstatement, complete-up-to-question recovery, and global round restarts with full audit logging.

## Quick Local Development

```powershell
# 1. Install dependencies across root, client, and server
npm ci
npm --prefix client ci
npm --prefix server ci

# 2. Run test suite
npm test

# 3. Build production client & server bundles
npm run build

# 4. Run development mode (Vite :5173 + Express/WS :4000)
npm run dev
```

Or serve the built production SPA + local API server directly:

```powershell
node server/dist/index.js
```

## Production Deployment Documentation

- [`PROJECT_AUDIT.md`](PROJECT_AUDIT.md) — Architecture, dependencies, routes, security & gap audit
- [`BACKEND_READINESS.md`](BACKEND_READINESS.md) — 26+ PostgreSQL entities, RLS, Storage, and Edge Function matrix
- [`SUPABASE_DEPLOYMENT.md`](SUPABASE_DEPLOYMENT.md) — Step-by-step Supabase CLI migration, secret & Edge Function setup
- [`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) — Vercel GitHub import, environment variables & SPA verification
- [`SECURITY_CHECKLIST.md`](SECURITY_CHECKLIST.md) — Pre-event security sign-off checklist
- [`LIVE_EVENT_TESTING.md`](LIVE_EVENT_TESTING.md) — Multi-browser & 30-team rehearsal validation script
- [`.env.example`](.env.example) — Required environment variable template
