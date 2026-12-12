# FULL HOUSE contributor guide

FULL HOUSE runs DBIT's live team competition. Read docs/PROJECT_CONTEXT.md for the source conflicts and docs/EVENT_RULES_AND_WORKFLOWS.md before changing gameplay. The 9 December 2026 onboarding snapshot is in docs/CURRENT_STATE_AUDIT.md.

## Architecture and conventions

The TypeScript React SPA lives in client/src. Use the existing role portals, API adapter, state types and validation boundary. Keep the light poster palette in index.css and verify narrow screens at normal zoom. Hosted requests go to five Supabase Edge Functions over PostgreSQL. Local development uses a separate Express, SQLite and WebSocket implementation under server/src. A local behavior change does not automatically reach Edge. Identify the affected backend in every change.

Use npm and the three existing lockfiles. Run npm run dev, npm run build and npm test from the root. See docs/DEVELOPMENT_SETUP.md for prerequisites and test limitations. Exercise role transitions, repeated commands, concurrent finishes and reconnect on the backend being changed. Use isolated test data and perform a multi-device rehearsal before event sign-off.

## Competition and operations

Enforce single active team login, assigned five-question unlock, sequential technical tasks 1–10, admin-confirmed checkpoints and QR-only volunteer verification. Apply server time to ranking. Run each competition under a fresh ID with archived history. Validate one shuffled 4×4 puzzle and award exactly one winner and one distinct runner-up. Ask organizers to resolve undecided ranking or event data before encoding it.

Keep credentials, organizer keys, solution sets and private roster data out of client code, Git, logs and reports. Authorize every privileged operation server-side. Use atomic, retry-safe writes for competitive outcomes. Avoid copying bootstrap credentials from the local implementation.

Keep changes small and preserve existing work. Retain production data, deployment and Git history. Preserve Vercel/Supabase as rollback until an approved cutover. The target is Lovable plus Firebase with one authoritative backend per run. Wait for the separate implementation brief before migration. Avoid destructive resets, production pushes and applying production migrations during onboarding.
