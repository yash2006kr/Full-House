# Codebase map

Paths are relative to the repository root.

| Location | Start here for |
|---|---|
| client/index.html, client/src/main.tsx, App.tsx under client/src | HTML mount, StrictMode, router and error boundaries. Participant at /, admin at /admin and /admin/dashboard, scanner at /volunteer and /volunteer/scanner, public standings at /leaderboard. |
| client/src/pages | ParticipantPortal owns login, bootstrap, refresh and round rendering. AdminPortal composes host tools. VolunteerPortal operates the camera. PublicLeaderboard renders standings. |
| client/src/components/participant | Round1Unlock, Round2Bingo and Round3Reveal own the three round interactions. |
| client/src/components/admin | TeamImportWizard, TeamAccessCodeCard, VolunteerManagerPanel, VolunteerWorkspace, LiveTeamMonitorPanel, ViolationsPanel, AdminRecoveryPanel and AdminContentPanels. |
| client/src/components and components/ui beneath it | FragmentImage fetch/cache, TeamQrBadge, FestiveArt, connectivity, toast, confirmation, loading and error states. |
| client/src/lib and client/src/types.ts | api selects transport and stores tab tokens; supabase creates hosted client; normalize validates workspace shape; useRealtime resynchronizes; diagnostics and time support display. Handwritten view types. |
| client/src/index.css, client/public/logos | Teal, cream, navy, green and gold tokens; DBIT and AWS Student Builder Group logo variants. |
| server/src | index initializes DB and sockets; app mounts routes; config, db, engine, security, seed, poster and realtime support local operations. routes contains auth, participant, volunteer, admin, recovery and leaderboard. |
| supabase/functions | Five role/feature entry points. _shared/platform.ts handles event setup, auth, ranking and broadcasts; teamState.ts builds participant projections; adminRecovery.ts handles recovery. |
| supabase/migrations | 001 base schema; 002 adds entities, RLS, storage and publication; 003 grants; 004 default competition content; 005 venue change. seed_test.sql is separate test data. |
| server/tests | competition, event_readiness, final_controls_and_anticheat, readiness_and_riddles, recovery_and_scoring. Local HTTP integration tests with temporary SQLite databases. |
| scripts/dev.mjs, client/vite.config.ts, vercel.json | Starts two local processes, proxies API/socket requests, builds and rewrites SPA routes. Dockerfile and docker-compose.yml support a separate Node deployment. |
| Root Markdown and docs | README plus deployment, security, audit, readiness and live testing references. The eight onboarding documents accompany the existing architecture and deployment notes. |
