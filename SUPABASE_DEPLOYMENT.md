# FULL HOUSE — Supabase Production Deployment Guide

Follow these steps to provision and connect your remote Supabase project. All CLI commands use the pinned local `supabase` devDependency in this repository (`npx supabase ...`).

---

## 1. Prerequisites

1. A Supabase account and newly created Supabase project (choose a region close to `Asia/Kolkata`, such as Mumbai `ap-south-1`).
2. Node.js 22+ installed locally (`npm ci` already completed at root).
3. Your Supabase **Project Reference ID**, **Project URL**, **Publishable/Anon Key**, **Service Role Key**, and **Database Password**.

---

## 2. Log In & Link Your Project

From the repository root:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
```

Confirm link status without printing secrets:

```powershell
npx supabase status
```

---

## 3. Apply Database Migrations & Storage Bucket

Push the production schema, RLS policies, Realtime publication, and private `poster-fragments` bucket:

```powershell
npx supabase db push
```

Verified migration files in order:
1. `supabase/migrations/001_initial_schema.sql`
2. `supabase/migrations/002_production_entities_rls_realtime.sql`

*(Optional staging/test initialization only)* If your staging database needs an empty default event row before any admin logs in, execute `supabase/seed_test.sql` in the SQL Editor (or let the `auth` Edge Function initialize the default event automatically on first request). **Do not seed fake demo teams into production.**

---

## 4. Configure Edge Function Secrets

Generate a strong 64-character hex signing secret (`FH_AUTH_SECRET`) and unique bootstrap passcodes, then set them in Supabase Vault/Secrets:

```powershell
npx supabase secrets set `
  FH_AUTH_SECRET="REPLACE_WITH_64_CHAR_RANDOM_HEX" `
  FH_BOOTSTRAP_SUPER_ADMIN_CODE="REPLACE_WITH_UNIQUE_SUPER_ADMIN_CODE" `
  FH_BOOTSTRAP_ADMIN_CODE="REPLACE_WITH_UNIQUE_EVENT_ADMIN_CODE" `
  FH_INITIAL_TEAM_ACCESS_CODE="REPLACE_WITH_4_DIGIT_CODE" `
  FH_ALLOWED_ORIGINS="https://your-production-domain.vercel.app"
```

> **Important:** `FH_BOOTSTRAP_SUPER_ADMIN_CODE` and `FH_BOOTSTRAP_ADMIN_CODE` are only used when `staff_users` has zero admin records (first login). After logging in once as Admin, rotate or manage codes securely through the Admin Dashboard. Never commit these values to Git.

---

## 5. Deploy Edge Functions

Deploy all five functions with gateway JWT verification disabled (our functions verify custom `x-fh-token` HMAC session tokens and staff/team roles internally while verifying Supabase `apikey`):

```powershell
npx supabase functions deploy auth --no-verify-jwt
npx supabase functions deploy participant --no-verify-jwt
npx supabase functions deploy volunteer --no-verify-jwt
npx supabase functions deploy admin --no-verify-jwt
npx supabase functions deploy leaderboard --no-verify-jwt
```

Verify deployed functions in Supabase Dashboard -> **Edge Functions**.

---

## 6. Configure the 4-Digit Common Team Access Code & Content

1. Open your deployed `/admin` URL and sign in using your bootstrap Super Admin / Event Admin code.
2. Under **TEAM ACCESS CODE**, verify or generate the single 4-digit access code shared by all participating teams.
3. Under **Content / Round 1 & Round 2 / Poster**, review riddle sets, 25 Bingo tasks, verification stations, and upload the event reveal poster (which stores securely in the private `poster-fragments` Storage bucket).
4. Import your official teams Excel/CSV roster via **Teams & Export -> Import Roster**.
