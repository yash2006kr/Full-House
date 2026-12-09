# FULL HOUSE — Vercel + Firebase Blaze Deployment Guide

This guide configures **Vercel** frontend hosting directly from the existing GitHub repository (`yash2006kr/Full-House`) while keeping the authoritative backend on **Firebase Blaze** (`full-house-event-2026-8f7b6`).

> **Rollback & Preview Safety:** Deploy branch `feat/firebase-blaze-restored` as a **Vercel Preview Deployment** first. Do **not** merge to `main` or overwrite the existing Production deployment until the Firebase Blaze Preview passes end-to-end and two-phone QR rehearsal tests.

---

## 1. Vercel Project & Build Configuration

Root [vercel.json](vercel.json) is already configured for the Vite/React SPA in `client/`:

- **Root Directory:** `./` (repository root — **do not** change to `client`, because `vercel.json` runs `--prefix client` and `client/package.json` references the parent workspace)
- **Framework Preset:** `Vite`
- **Install Command:** `npm --prefix client ci`
- **Build Command:** `npm --prefix client run build`
- **Output Directory:** `client/dist`
- **SPA Rewrites:** All non-asset routes (`/`, `/leaderboard`, `/admin`, `/volunteer`, `/admin/dashboard`, `/volunteer/scanner`) rewrite to `/index.html`.
- **Cache Headers:** Immutable 1-year caching for `/assets/*` and 24-hour caching for `/logos/*`.

---

## 2. Connect GitHub Repository to Vercel (Preview First)

1. Sign in to [vercel.com](https://vercel.com) and select your existing `Full-House` project (or click **Add New → Project** → **Import Git Repository** → `yash2006kr/Full-House`).
2. Under **Settings → Build & Development Settings**, confirm **Root Directory** is `./` (empty/default) so root `vercel.json` controls the install, build, output directory, and SPA rewrites.
3. Keep **Production Branch** on `main` so your existing production deployment remains untouched.
4. Pushing to `feat/firebase-blaze-restored` automatically triggers a **Preview Deployment** (or click **Deployments → Create Deployment** for branch `feat/firebase-blaze-restored`).

---

## 3. Configure Public Firebase Environment Variables in Vercel

Under **Project Settings → Environment Variables**, add these **public** client variables scoped to **Preview** (for `feat/firebase-blaze-restored` testing, and later **Production** at cutover):

| Variable | Value |
| --- | --- |
| `VITE_FIREBASE_API_KEY` | `AIzaSyA1o-ul71a_KScmX5YBINE_hxCIj2naNoY` |
| `VITE_FIREBASE_AUTH_DOMAIN` | `full-house-event-2026-8f7b6.firebaseapp.com` |
| `VITE_FIREBASE_PROJECT_ID` | `full-house-event-2026-8f7b6` |
| `VITE_FIREBASE_STORAGE_BUCKET` | `full-house-event-2026-8f7b6.firebasestorage.app` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `520197071283` |
| `VITE_FIREBASE_APP_ID` | `1:520197071283:web:3c37f9e008d44d4b106bc6` |
| `VITE_FIREBASE_REGION` | `asia-south1` |

Optional variables:
- `VITE_EVENT_NAME` (default `FULL HOUSE`)
- `VITE_SCHEDULED_START_ISO` (e.g. `2026-12-10T10:00:00+05:30`)
- `VITE_FIREBASE_APP_CHECK_SITE_KEY` (only if App Check is enforced)

> **Security Rule:** NEVER add `SERVER_HMAC_SECRET`, Firebase Admin SDK credentials, or any service-account JSON to Vercel `VITE_*` variables. Any `VITE_*` variable is bundled into public client JavaScript.

---

## 4. Deploy Firebase Backend Separately (Firebase CLI)

Vercel hosts only the static React/Vite frontend. All privileged backend logic runs on Firebase Blaze (`asia-south1`):

```powershell
cd firebase-staging
firebase deploy --only "firestore:rules,firestore:indexes,storage,functions" --project full-house-event-2026-8f7b6
```

---

## 5. Authorize Vercel Domains in Firebase Authentication

1. Copy your Vercel Preview URL (e.g., `full-house-git-feat-firebase-blaze-restored-<scope>.vercel.app`) and Production URL.
2. Open **Firebase Console → `full-house-event-2026` → Authentication → Settings → Authorized domains**.
3. Click **Add domain** and add your Vercel domain(s).

---

## 6. Verify the Vercel Preview Deployment

1. Trigger a **Redeploy** on the Preview deployment after saving the `VITE_FIREBASE_*` environment variables.
2. Test hard refresh (`F5`) on:
   - `https://<preview-domain>.vercel.app/`
   - `https://<preview-domain>.vercel.app/leaderboard`
   - `https://<preview-domain>.vercel.app/admin`
   - `https://<preview-domain>.vercel.app/volunteer`
3. Sign in as Admin at `/admin`, generate/publish the canonical 16-fragment poster, click **Prepare New Event**, click **Start Event**, and complete a two-phone volunteer QR scan rehearsal before promoting to Production.
