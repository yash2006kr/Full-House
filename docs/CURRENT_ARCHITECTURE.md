# Current architecture

React 19, React Router 7, Vite 6, TypeScript and Tailwind 4 form one SPA. App.tsx isolates role portals behind error boundaries. The participant landing route and dedicated staff routes share the design tokens. xlsx handles roster import, qrcode renders codes and html5-qrcode reads camera frames.

## Request and recovery paths

| Mode | Request | Identity and updates |
|---|---|---|
| Hosted configuration | Vercel serves client/dist. lib/api.ts maps /api to auth, participant, admin, volunteer or leaderboard at the Edge Functions base URL. x-fh-route selects the operation. Deno handlers use a service-role Postgres client. | The gateway receives the public key; x-fh-token carries the signed application session. Team and staff session rows, revocation and role checks provide game identity. Supabase JS session persistence and automatic refresh are disabled. |
| Local configuration | Without the Supabase URL/key pair, Vite forwards /api and /ws to localhost:4000. Express routes call the SQLite engine; Jimp generates local poster files. | Local bearer tokens and WebSockets. server/data is the default private runtime area. Integration tests initialize independent databases. |

In hosted mode useRealtime subscribes to fullhouse:live broadcasts and row changes for events, event_results, checkpoints and team_presence. Rejoining the channel, foregrounding the tab and network recovery can request a snapshot. Channel failure enables six-second fallback polling. Browser sessionStorage is tab-scoped per role and entity. A single presence row does not enforce exclusive login.

buildTeamFullState reads event settings and joins a projection in application code from teams, attempts, tasks, completions, fragment unlocks, placements, presence and feedback. The frontend requires event identity/status, team identity/state and arrays for dossiers, tasks, fragments and placements. Parallel reads and multiple mutations are separate database operations. Timing of a broadcast does not establish that every dependent write succeeded.

Private poster-fragments storage contains the uploaded master and individual PNG assets. Edge checks staff identity or team fragment entitlement before returning bytes. Local poster generation and hosted upload have different behavior. See CURRENT_STATE_AUDIT.md and MIGRATION_READINESS.md for the persistence map.
