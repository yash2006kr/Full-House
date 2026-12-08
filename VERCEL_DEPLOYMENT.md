# FULL HOUSE — Vercel Production Deployment Guide

This guide configures automatic production and preview deployments on Vercel directly from your private GitHub repository (`full-house-event`).

---

## 1. Repository Build Configuration

Root [`vercel.json`](vercel.json) is pre-configured for the `client/` Vite application:
- **Framework:** `vite`
- **Install Command:** `npm --prefix client ci`
- **Build Command:** `npm --prefix client run build`
- **Output Directory:** `client/dist`
- **SPA Rewrites:** Routes all non-static paths (`/`, `/leaderboard`, `/admin`, `/volunteer`, `/admin/dashboard`, `/volunteer/scanner`) to `/index.html`.
- **Asset Cache Headers:** Long-term immutable caching for `/assets/*` and 24-hour caching for `/logos/*`.

---

## 2. Import Into Vercel

1. Sign in to Vercel (`https://vercel.com`) and select **Add New -> Project**.
2. Choose **Import Git Repository** and authorize access to your private GitHub repository **`full-house-event`**.
3. Confirm Vercel detects root settings from `vercel.json` (leave **Root Directory** at `./`).

---

## 3. Configure Environment Variables in Vercel

Add the following **public** client variables under **Project Settings -> Environment Variables** (Production & Preview):

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Your Supabase Project URL (`https://<project-ref>.supabase.co`) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Your Supabase Publishable/Anon key |
| `VITE_EVENT_NAME` | `FULL HOUSE` |
| `VITE_SCHEDULED_START_ISO` | `2026-12-10T10:00:00+05:30` |

> **Security Rule:** NEVER add `SUPABASE_SERVICE_ROLE_KEY`, `FH_AUTH_SECRET`, `ADMIN_ACCESS_CODE`, or `SUPER_ADMIN_ACCESS_CODE` to Vercel `VITE_*` variables. Any `VITE_*` variable is compiled publicly into the browser JavaScript bundle.

---

## 4. Deploy & Verify Direct Routes

1. Click **Deploy** (or push a commit to `main`).
2. After deployment completes, test hard navigation and page reload (`F5`) on:
   - `https://<your-domain>.vercel.app/`
   - `https://<your-domain>.vercel.app/leaderboard`
   - `https://<your-domain>.vercel.app/admin`
   - `https://<your-domain>.vercel.app/volunteer`
3. Verify zero `404` or CORS errors in DevTools Network/Console, and confirm Supabase Edge Functions respond to `/event/public-info` and `/leaderboard`.
4. Copy your exact production Vercel URL into Supabase secret `FH_ALLOWED_ORIGINS` (`SUPABASE_DEPLOYMENT.md` Step 4) so Edge Function CORS restricts origins strictly to your live site.
