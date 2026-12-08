# FULL HOUSE — Production Security Checklist

Verify every item below before admitting participants or sharing public competition URLs.

## 1. Secrets & Repository Hygiene
- [ ] Confirm `.env`, `.env.local`, `*.sqlite*`, `.auth_secret`, and build logs are excluded via `.gitignore` and never committed to GitHub.
- [ ] Confirm `VITE_*` variables in Vercel contain **only** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (public key), and public display metadata.
- [ ] Confirm `SUPABASE_SERVICE_ROLE_KEY`, `FH_AUTH_SECRET`, and bootstrap admin codes live exclusively in Supabase Edge Function secrets.
- [ ] Restrict `FH_ALLOWED_ORIGINS` in Supabase secrets to your exact production Vercel URL(s) instead of `*`.

## 2. Authentication & Session Isolation
- [ ] Rotate the Common 4-Digit Team Access Code under Admin **TEAM ACCESS CODE** before sharing with teams; lock ordinary rotation automatically after event start.
- [ ] Confirm Team Login exposes **only** Team Leader Email and Common 4-Digit Event Access Code (zero team dropdowns, zero per-team PINs in frontend payloads).
- [ ] Confirm unique `leader_email` mapping per team in the roster.
- [ ] Rotate all bootstrap staff/volunteer passcodes or revoke unused volunteer accounts before go-live.
- [ ] Verify participant tokens live in per-tab `sessionStorage` (`client/src/lib/api.ts`), allowing multi-tab testing without cross-session leakage.

## 3. Row-Level Security & Server Authority
- [ ] Verify RLS is enabled across all 39 PostgreSQL tables (`supabase/migrations/002_production_entities_rls_realtime.sql`).
- [ ] Confirm anonymous browser requests cannot directly query `teams.leader_email`, `unlock_questions.accepted_answers_json`, `tasks.accepted_answers_json`, `event_access_codes`, or `staff_users`.
- [ ] Confirm all game mutations (answers, QR scans, points ledger deltas, tab-switch elimination, checkpoints, winner declaration) run exclusively inside server/Edge Function handlers using `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] Confirm the `poster-fragments` Storage bucket remains private (`public = false`) so ununlocked puzzle tiles cannot be guessed or fetched directly.

## 4. Anti-Cheating & Audit Integrity
- [ ] Confirm `tabMonitoringEnabled` and penalty policy settings (`tabSwitchPenaltyPoints`, `questionRetryPenaltyPoints`, max 3 warnings) are verified under **Admin -> Settings**.
- [ ] Confirm deleted/revoked volunteer sessions immediately return `403 STAFF_SESSION_INVALID` and force logout.
- [ ] Confirm administrative actions (bulk delete, warning reset, round restart, checkpoint finalization) append immutable entries in `audit_logs`.
