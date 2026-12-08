# FULL HOUSE — Complete Project Audit

## 1. Executive Summary

**FULL HOUSE** is a competition platform built as a two-package npm monorepo:
- **Frontend (`client/`):** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + React Router DOM v7 (`BrowserRouter`), deployed as a static SPA on **Vercel**.
- **Backend / Dual Runtime:**
  1. **Local Event Server (`server/`):** Node.js ESM + Express 4 + `node:sqlite` + WebSocket (`ws`) server for standalone localhost / LAN execution and integration testing (`npm test`).
  2. **Production Serverless Backend (`supabase/`):** Supabase PostgreSQL migrations (`001_initial_schema.sql` + `002_production_entities_rls_realtime.sql`), private Storage bucket (`poster-fragments`), Row-Level Security (RLS) policies, Supabase Realtime publication (`supabase_realtime`), and five Deno/TypeScript Edge Functions (`auth`, `participant`, `volunteer`, `admin`, `leaderboard`).

When `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (or `VITE_SUPABASE_ANON_KEY`) are configured in Vercel/Vite, `client/src/lib/api.ts` and `client/src/lib/useRealtime.ts` route API calls directly to Supabase Edge Functions and subscribe to Supabase Realtime (`broadcast` + `postgres_changes`). When omitted, the SPA uses relative `/api/*` and `/ws` against the local Node.js server.

---

## 2. Technology Stack Audit

| Layer | Technology | Observed Entry / Config |
| --- | --- | --- |
| Frontend framework | React 19.0 (`react`, `react-dom`) | [`client/src/main.tsx`](client/src/main.tsx) |
| Language | TypeScript 5.8 (`client` & `server`) | [`client/tsconfig.json`](client/tsconfig.json), [`server/tsconfig.json`](server/tsconfig.json) |
| Package manager | npm (workspaces split via root orchestration + `client/` & `server/` lockfiles) | [`package.json`](package.json), [`package-lock.json`](package-lock.json) |
| Build tool | Vite 6.4 (`@vitejs/plugin-react`, `@tailwindcss/vite`) | [`client/vite.config.ts`](client/vite.config.ts) |
| Routing | React Router DOM 7.4 (`BrowserRouter`) | [`client/src/App.tsx`](client/src/App.tsx) |
| Styling | Tailwind CSS v4 | [`client/src/index.css`](client/src/index.css) |
| QR Code / Parsing | `qrcode`, `html5-qrcode`, `xlsx`, `lucide-react` | [`client/package.json`](client/package.json) |
| Supabase Client | `@supabase/supabase-js` | [`client/src/lib/supabase.ts`](client/src/lib/supabase.ts) |
| Supabase CLI | Pinned local devDependency (`supabase` 3.5.0) | [`package.json`](package.json) |
| Local Server Runtime | Express 4 + `node:sqlite` + `ws` + `jimp` + `multer` | [`server/src/app.ts`](server/src/app.ts), [`server/src/db.ts`](server/src/db.ts) |
| Deployment Config | Vercel Vite SPA config | [`vercel.json`](vercel.json) |

---

## 3. Routing & Client Entry Audit

- **Entry HTML:** [`client/index.html`](client/index.html) loads Google Fonts (`Inter`, `JetBrains Mono`) and mounts `#root` cleanly with relative `/assets/*` bundle paths.
- **SPA Routes (`BrowserRouter`):**
  - `/` — Participant login + active round portal + public scheduled countdown banner.
  - `/leaderboard` — Public real-time leaderboard & winner verification panel.
  - `/admin` & `/admin/dashboard` — Unified administrator command center (Teams & Export, Team Access Code card, Event Controls, Checkpoints, Volunteers, Poster Reveal, Recovery, Audit/Activity).
  - `/volunteer` & `/volunteer/scanner` — Station volunteer QR scanner & manual station approval portal.
  - `*` — Client-side redirect fallback to `/`.
- **Direct Navigation & Refresh:** Configured for both local Express (`app.get('*')` serving `client/dist/index.html`) and Vercel (`vercel.json` `rewrites` routing non-asset paths to `/index.html`).

---

## 4. Static Assets Audit

All branding assets reside in [`client/public/logos/`](client/public/logos) (`aws-sbg-dark.png`, `aws-sbg-white.png`, `dbit-dark.png`, `dbit-white.png`) so Vite copies them directly into `client/dist/logos/` during `npm run build`. No external unbundled image links or missing relative assets were found during browser route testing.

---

## 5. Authentication, Session Isolation & Storage Audit

- **Session Isolation (`sessionStorage`):** [`client/src/lib/api.ts`](client/src/lib/api.ts) stores per-tab tokens exclusively in `sessionStorage` (`full-house-team-*`, `full-house-staff-*`, `full-house-volunteer-*`) and purges legacy `localStorage` keys (`fh_team_token`, `fh_staff_token`, `fh_volunteer_token`) on load so multiple concurrent team logins in different browser tabs never overwrite one another.
- **Participant Login:** Enforces exactly two fields — **Team Leader Email** and **Common 4-Digit Event Access Code** (`/api/auth/team`). Verified server-side against stored hash (`scrypt`/`pbkdf2`) with zero client-side PIN or team-dropdown exposure.
- **Staff & Volunteer Login:** Verified server-side via `/api/auth/admin` and `/api/auth/volunteer`. Inactive or revoked volunteers immediately return HTTP `403` (`STAFF_SESSION_INVALID`) and trigger automatic logout (`fh-auth-invalid`).
- **Tab-Switch Anti-Cheating:** [`client/src/pages/ParticipantPortal.tsx`](client/src/pages/ParticipantPortal.tsx) listens to `visibilitychange` (with 120ms unload cancellation guard) and posts idempotent warnings via `/api/team/tab-warning` (`keepalive: true`), deducting configurable points and auto-eliminating at warning 3/3. Reinstating/resetting warnings restores eligibility on both team state and leaderboard immediately.

---

## 6. Mock vs. Persistent State Findings & Corrections Made

| Component / Area | Prior State | Production Resolution |
| --- | --- | --- |
| Unused demo helper (`server/src/demoData.ts`) | Unreferenced file from old separate-demo UI | Deleted permanently; unified single-event architecture uses `teams` table and `is_demo = 0`. |
| Local vs. Cloud backend routing | Only Node.js `/api/*` + `/ws` wired in frontend | Added `client/src/lib/supabase.ts`, Edge Function router in `client/src/lib/api.ts`, and dual Supabase Realtime/WebSocket support in `client/src/lib/useRealtime.ts`. |
| Direct `fetch()` calls bypassing `apiRequest` | 3 places (`FragmentImage.tsx`, CSV export in `AdminContentPanels.tsx`, `tab-warning` in `ParticipantPortal.tsx`) | Refactored all 3 to use `prepareApiFetch()` so Supabase Edge headers (`apikey`, `Authorization`, `x-fh-route`, `x-fh-token`) work everywhere. |
| Vite `import.meta.env` TypeScript check | Missing `vite-env.d.ts` caused `tsc -b` error on `client/src/lib/supabase.ts` | Added `client/src/vite-env.d.ts` declaring typed `VITE_*` variables. |
| Supabase schema coverage | `001_initial_schema.sql` lacked RLS policies, Storage bucket, Realtime publication, and auxiliary tables | Added `supabase/migrations/002_production_entities_rls_realtime.sql` covering all entities, RLS, private `poster-fragments` bucket, and `supabase_realtime`. |
| Supabase serverless handlers | None existed under `supabase/functions/` | Created `_shared/platform.ts`, `_shared/teamState.ts`, `_shared/adminRecovery.ts`, `auth`, `participant`, `volunteer`, `admin`, and `leaderboard`. |
| GitHub / Vercel config | No root `package-lock.json` or `vercel.json`; insecure old `.env.example` | Generated root `package-lock.json`, created `vercel.json`, hardened `.gitignore`, and sanitized `.env.example`. |

---

## 7. Remaining External Actions Required for Remote Go-Live

Remote Supabase and Vercel projects have not been created/linked from this workstation yet:
1. Create a Supabase project, link via `npx supabase link --project-ref <ref>`, set Edge secrets (`FH_AUTH_SECRET`, bootstrap admin codes, `FH_ALLOWED_ORIGINS`), push migrations (`001` & `002`), and deploy Edge Functions.
2. Import the private GitHub repository into Vercel, configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, and deploy.
